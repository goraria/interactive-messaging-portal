import type { Query } from "drizzle-orm"
import { beforeEach, expect, it, vi } from "vitest"
import { mockDrizzleQueries } from "./helpers/drizzle-query"

const state = vi.hoisted(() => ({
  execute: vi.fn(), publish: vi.fn(), platform: vi.fn(), jobs: [] as Record<string, unknown>[],
  database: undefined as ReturnType<typeof mockDrizzleQueries> | undefined,
}))
vi.mock("@/database", () => ({ getDatabase: () => state.database }))
vi.mock("@/services/realtime", () => ({ rawPublishConversationEvent: state.publish }))
vi.mock("@/services/chat-platform", () => ({ rawChatPlatformRequest: state.platform }))
vi.mock("@/utils/environment", () => ({ appUrl: "https://chat.example" }))

import { rawAppendChatEvent } from "@/models/index"
import { type ChatTransaction } from "@/models/index"
import { rawDispatchChatEvents } from "@/models/chat-delivery"
import { createServiceError } from "@/utils/service"

beforeEach(() => {
  state.jobs = []
  state.database = mockDrizzleQueries(state.execute)
  state.execute.mockReset().mockImplementation(async ({ sql }: Query) => {
    if (sql.startsWith('with "selected_deliveries"')) return state.jobs
    if (sql.startsWith('with "inserted_event"')) return [{ id: "event-id" }]
    return []
  })
  state.publish.mockReset().mockResolvedValue(undefined)
  state.platform.mockReset()
})

it.each([
  ["message.created", ["realtime", "insight", "notification", "discovery"]],
  ["message.updated", ["realtime", "insight", "discovery"]],
  ["receipt.read", ["realtime", "insight"]],
])("writes %s and all of its outbox destinations atomically in one DB round trip", async (type, destinations) => {
  const tx = state.database as unknown as ChatTransaction
  expect(await rawAppendChatEvent(tx, "conversation", "actor", type, "entity")).toBe("event-id")
  expect(state.execute).toHaveBeenCalledOnce()
  const compiled = state.execute.mock.calls[0]![0] as Query
  expect(compiled.sql).toContain('insert into "chat_event"')
  expect(compiled.sql).toContain('insert into "chat_delivery"')
  expect(compiled.params.slice(4)).toEqual(destinations)
})

it("claims only realtime deliveries on the fast path and publishes no message text", async () => {
  state.jobs = [{ event_id: "event", id: "event", destination: "realtime", attempts: 1,
    conversation_id: "conversation", entity_id: "message", sequence: "42", type: "message.created" }]
  expect(await rawDispatchChatEvents(undefined, "realtime")).toEqual({ claimed: 1, delivered: 1, failed: 0 })
  const claim = state.execute.mock.calls[0]![0] as Query
  expect(claim.sql).toMatch(/and \("chat_delivery"\."destination" = \$\d+\)/)
  expect(claim.sql).toContain('for update of "chat_delivery" skip locked')
  expect(claim.params).toContain("realtime")
  expect(state.publish).toHaveBeenCalledWith("event", expect.any(String))
  expect(state.platform).not.toHaveBeenCalled()
})

it("keeps the realtime outbox retryable when durable WebSocket publication fails", async () => {
  state.jobs = [{ event_id: "event", id: "event", destination: "realtime", attempts: 1,
    conversation_id: "conversation", entity_id: "message", sequence: "42", type: "message.created" }]
  state.publish.mockRejectedValueOnce(new Error("Signal bus offline"))
  expect(await rawDispatchChatEvents(undefined, "realtime")).toEqual({ claimed: 1, delivered: 0, failed: 1 })
  const update = state.execute.mock.calls[1]![0] as Query
  expect(update.sql).toContain('"available_at" = clock_timestamp()')
  expect(update.sql).toMatch(/"lease_token" = \$\d+/)
  expect(update.params).toContain(null)
  expect(update.sql).not.toContain('"delivered_at" =')
})

it("records the service status when notification fan-out fails", async () => {
  state.jobs = [{ event_id: "event", id: "event", destination: "notification",
    attempts: 1, conversation_id: "conversation", entity_id: "message",
    sequence: "42", type: "message.created" }]
  state.execute.mockImplementationOnce(async () => state.jobs)
  state.execute.mockImplementationOnce(async () => [{ external_user_id: "recipient" }])
  state.platform.mockRejectedValueOnce(
    createServiceError(503, "platform_request_failed", { status: 502 })
  )
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    expect(await rawDispatchChatEvents()).toEqual({ claimed: 1, delivered: 0, failed: 1 })
    expect(state.execute.mock.calls[2]![0].params).toContain("platform_request_failed_502")
    expect(warning).toHaveBeenCalledWith("[background] chat_delivery_failed", {
      "notification:platform_request_failed_502": 1,
    })
  } finally {
    warning.mockRestore()
  }
})

it("persists the upstream retry delay for throttled Insight events", async () => {
  state.jobs = [{
    event_id: "event", id: "event", destination: "insight", attempts: 1,
    conversation_id: "conversation", entity_id: "message", type: "message.created",
  }]
  state.platform.mockRejectedValueOnce(createServiceError(429, "platform_request_failed", {
    status: 429, retryAfterSeconds: 90,
  }))
  const warning = vi.spyOn(console, "warn").mockImplementation(() => {})
  try {
    expect(await rawDispatchChatEvents()).toMatchObject({ delivered: 0, failed: 1 })
    expect(state.execute.mock.calls[1]![0].params).toEqual(
      expect.arrayContaining([90, "platform_request_failed_429"])
    )
  } finally {
    warning.mockRestore()
  }
})
