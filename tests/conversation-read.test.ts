import { beforeEach, expect, it, vi } from "vitest";
import { drizzle } from "drizzle-orm/postgres-js";
const fixture = vi.hoisted(() => ({ rows: vi.fn(), access: vi.fn(), database: {} as unknown }));
vi.mock("@/database", () => ({ getDatabase: () => fixture.database }));
vi.mock("@/models/index", async (original) => ({
  ...await original<typeof import("@/models/index")>(),
  rawChatRows: fixture.rows,
  rawCheckConversationAccess: fixture.access,
  rawAppendChatEvent: vi.fn(),
  rawRequireChatManager: vi.fn(),
}));
vi.mock("@/utils/formatter", () => ({
  formatChatConversation: (row: unknown) => row,
}));
import { rawGetChatConversation } from "@/models/conversation";

beforeEach(() => { vi.resetAllMocks(); fixture.database = drizzle.mock(); });
it("reads detail in one round trip scoped to the active member and exact conversation", async () => {
  fixture.rows.mockResolvedValue([{ id: "conversation-a" }]);
  await expect(
    rawGetChatConversation("conversation-a", "viewer-a"),
  ).resolves.toEqual({ id: "conversation-a" });
  const query = fixture.rows.mock.calls[0]![0].toSQL();
  expect(query.sql).toContain('"viewer_membership"."left_at" is null');
  expect(query.sql).toContain('"viewer_membership"."user_id" =');
  expect(query.params).toContain("viewer-a");
  expect(query.params).toContain("conversation-a");
  expect(fixture.rows).toHaveBeenCalledOnce();
  expect(fixture.access).not.toHaveBeenCalled();
});
it.each([403, 404])(
  "preserves access denial %i when the scoped read returns nothing",
  async (statusCode) => {
    fixture.rows.mockResolvedValue([]);
    fixture.access.mockRejectedValue({ statusCode });
    await expect(
      rawGetChatConversation("conversation-a", "outsider"),
    ).rejects.toEqual({ statusCode });
    expect(fixture.access).toHaveBeenCalledWith(
      fixture.database,
      "conversation-a",
      "outsider",
    );
  },
);
