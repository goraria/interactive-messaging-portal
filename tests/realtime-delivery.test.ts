import { beforeEach, expect, it, vi } from "vitest"
import { mockDrizzleQueries } from "./helpers/drizzle-query"
const state = vi.hoisted(() => ({ execute: vi.fn(), database: undefined as ReturnType<typeof mockDrizzleQueries> | undefined }))
vi.mock("@/database", () => ({
  getDatabase: () => state.database,
}))
import {
  rawPublishConversationEvent,
  rawReadConversationSignal,
} from "@/services/realtime"
beforeEach(() => {
  state.execute.mockReset()
  state.database = mockDrizzleQueries(state.execute)
})
it("publishes durably only with the owning dispatcher lease", async () => {
  state.execute.mockResolvedValue([{ event_id: "event" }])
  await rawPublishConversationEvent("event", "lease")
  const query = state.execute.mock.calls[0]![0]
  expect(query.sql).toContain('"delivered_at" = clock_timestamp()')
  expect(query.sql).toMatch(/where .*"lease_token" = \$\d+/)
  expect(query.sql).toMatch(/"destination" = \$\d+/)
  expect(query.params).toEqual(expect.arrayContaining(["event", "realtime", "lease"]))
  state.execute.mockResolvedValue([])
  await expect(
    rawPublishConversationEvent("event", "old-lease")
  ).rejects.toMatchObject({ statusCode: 409 })
})
it("reads committed events immediately without waiting for outbox delivery, with active membership checks", async () => {
  state.execute.mockResolvedValue([{ sequence: "42" }])
  expect(await rawReadConversationSignal("room", "member")).toBe("42")
  const query = state.execute.mock.calls[0]![0]
  for (const predicate of [
    '"chat_event"."created_at" >= "conversation_member"."joined_at"',
    '"conversation_member"."left_at" is null',
    '"user"."status" =',
    '"user"."deleted_at" is null',
    '"user"."ban_expires" <= now()',
  ])
    expect(query.sql).toContain(predicate)
  expect(query.params).toEqual(expect.arrayContaining(["room", "member", "active"]))
  expect(query.sql).not.toContain("chat_delivery")
  state.execute.mockResolvedValue([])
  await expect(rawReadConversationSignal("room", "removed")).rejects.toMatchObject(
    { statusCode: 403 }
  )
})
