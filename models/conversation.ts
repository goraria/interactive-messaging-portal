import "server-only";
import { randomUUID } from "node:crypto";
import { and, asc, count as sqlCount, desc, eq, exists, gte, gt, inArray, isNull, lte, or, sql } from "drizzle-orm";
import { alias } from "drizzle-orm/pg-core";
import { conversationsTable as conversations, conversationMembersTable as members, messagesTable as messages, chatBlocksTable as blocks, chatCallsTable as calls, chatEventsTable as events, userTable as users } from "@/database/schema";
import { getDatabase } from "@/database";
import { rawAppendChatEvent, rawChatRows, rawChatFields, rawChatMessageFields, rawCheckConversationAccess, rawRequireChatManager } from "@/models/index"
import { canManageMember } from "@/utils/chat-policy";
import { formatChatConversation } from "@/utils/formatter";
import { createServiceError } from "@/utils/service";
import {
  type ChatMembership,
  type startConversationSchema,
} from "@/schemas/chat-domain";
import type { z } from "@gorth-com/structure/cores/zod";

const summary = { id: conversations.id, slug: conversations.slug, type: conversations.type, title: conversations.title,
  createdById: conversations.createdById, metadata: conversations.metadata, archivedAt: conversations.archivedAt,
  createdAt: conversations.createdAt, updatedAt: conversations.updatedAt };

export function rawReadChatSignalMembership(conversationId: string, userId: string) {
  const db = getDatabase();
  const latest = db.select({ sequence: events.sequence }).from(events).where(and(eq(events.conversationId, members.conversationId), gte(events.createdAt, members.joinedAt))).orderBy(desc(events.sequence)).limit(1);
  return db.select({ sequence: sql<string>`coalesce((${latest}),0)::text` }).from(members).innerJoin(users, eq(users.id, members.userId))
    .where(and(eq(members.conversationId, conversationId), eq(members.userId, userId), isNull(members.leftAt), eq(users.status, "active"), isNull(users.deletedAt),
      or(isNull(users.bannedAt), lte(users.banExpires, sql`now()`))));
}

export async function rawListChatConversations(
  userId: string,
  limit: number,
  onlyId?: string,
) {
  const db = getDatabase();
  const cm = alias(members, "viewer_membership"), read = alias(messages, "last_read_message");
  const people = db.select({ value: sql`json_agg(json_build_object('id',${users.id},'externalUserId',${users.externalUserId},'name',${users.name},'email',${users.email},'image',${users.image},'status',${users.status},'metadata',${users.metadata},'lastSeenAt',to_char(timezone('UTC',${users.lastSeenAt}),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'syncedAt',to_char(timezone('UTC',${users.syncedAt}),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'createdAt',to_char(timezone('UTC',${users.createdAt}),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"'),'updatedAt',to_char(timezone('UTC',${users.updatedAt}),'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))` })
    .from(members).innerJoin(users, eq(users.id, members.userId)).where(and(eq(members.conversationId, conversations.id), isNull(members.leftAt)));
  const last = db.select(rawChatMessageFields(db, false)).from(messages).leftJoin(users, eq(users.id, messages.senderId))
    .where(and(eq(messages.conversationId, conversations.id), gte(messages.createdAt, cm.joinedAt)))
    .orderBy(desc(messages.createdAt), desc(messages.id)).limit(1).as("last_message");
  const latest = db.select({ value: sql`row_to_json(${sql.identifier("last_message")})` }).from(last);
  const unread = db.select({ n: sqlCount() }).from(messages).where(and(eq(messages.conversationId, conversations.id),
    sql`${messages.senderId}<>${userId}::uuid`, isNull(messages.deletedAt), gte(messages.createdAt, cm.joinedAt),
    or(isNull(cm.lastReadMessageId), exists(db.select({ id: read.id }).from(read).where(and(eq(read.id, cm.lastReadMessageId), eq(read.conversationId, conversations.id),
      sql`(${messages.createdAt},${messages.id}) > (${read.createdAt},${read.id})`))))));
  const rows = await rawChatRows<{
    id: string;
    unreadCount: number;
  }>(db.select({ ...summary, role: cm.role, mutedUntil: cm.mutedUntil,
    members: sql`coalesce((${people}),'[]'::json)`, lastMessage: sql`(${latest})`, unreadCount: sql<number>`(${unread})::int`,
  }).from(conversations).innerJoin(cm, and(eq(cm.conversationId, conversations.id), eq(cm.userId, userId), isNull(cm.leftAt)))
    .where(onlyId ? eq(conversations.id, onlyId) : undefined).orderBy(desc(conversations.updatedAt), desc(conversations.id)).limit(limit));
  return rows.map(formatChatConversation);
}
export async function rawGetChatConversation(id: string, userId: string) {
  // This query already filters by active membership and conversation ID. Avoid
  // two extra cloud round trips on every successful detail read.
  const rows = await rawListChatConversations(userId, 1, id);
  const result = rows.find((row) => row.id === id);
  if (!result) {
    // Preserve the existing forbidden/not-found distinction without ever
    // returning data from an unfiltered query.
    await rawCheckConversationAccess(getDatabase(), id, userId);
    throw createServiceError(404, "conversation_not_found");
  }
  return result;
}
export async function rawStartChatConversation(
  userId: string,
  input: z.infer<typeof startConversationSchema>,
) {
  const participants = [...new Set([userId, ...input.participantIds])].sort();
  if (input.type === "direct" && participants.length !== 2)
    throw createServiceError(400, "direct_requires_two_members");
  return getDatabase().transaction(async (tx) => {
    await tx.select({ lock: sql`pg_advisory_xact_lock(hashtextextended(${"chat-conversation:" + userId},0))` }).from(sql`(values (1)) as lock_scope(value)`);
    await tx.select({ lock: sql`pg_advisory_xact_lock(hashtextextended(${participants.join(":")},0))` }).from(sql`(values (1)) as lock_scope(value)`);
    const participantsFound = await rawChatRows(
      tx.select({ id: users.id }).from(users).where(and(inArray(users.id, participants), eq(users.status, "active"))),
    );
    if (participantsFound.length !== participants.length)
      throw createServiceError(400, "invalid_participant");
    const [blocked] = await rawChatRows(
      tx.select({ id: blocks.userId }).from(blocks).where(or(and(eq(blocks.userId, userId), inArray(blocks.targetId, participants)), and(eq(blocks.targetId, userId), inArray(blocks.userId, participants)))).limit(1),
    );
    if (blocked) throw createServiceError(403, "communication_blocked");
    if (input.type === "direct") {
      const [existing] = await rawChatRows(
        tx.select(summary).from(conversations).innerJoin(members, eq(members.conversationId, conversations.id))
          .where(and(eq(conversations.type, "direct"), isNull(members.leftAt))).groupBy(conversations.id)
          .having(and(eq(sqlCount(), 2), sql`bool_and(${inArray(members.userId, participants)})`)).limit(1),
      );
      if (existing) return formatChatConversation(existing);
    }
    const [count] = await rawChatRows(
      tx.select({ value: sqlCount() }).from(conversations).where(and(eq(conversations.createdById, userId), gt(conversations.createdAt, sql`now()-interval '1 minute'`))),
    );
    if (Number(count?.value) >= 5)
      throw createServiceError(429, "conversation_rate_limit");
    const id = randomUUID();
    const [conversation] = await rawChatRows(
      tx.insert(conversations).values({ id, slug: "conversation-" + id, type: input.type, title: input.title ?? null, createdById: userId }).returning(summary),
    );
    for (const participant of participants)
      await tx.insert(members).values({ conversationId: id, userId: participant, role: participant === userId ? "owner" : "member" });
    await rawAppendChatEvent(tx, id, userId, "conversation.created", id);
    if (!conversation)
      throw createServiceError(500, "conversation_create_failed");
    return formatChatConversation(conversation);
  });
}
export async function rawChangeChatConversation(
  id: string,
  userId: string,
  input: { title?: string; archived?: boolean; remove?: boolean },
) {
  return getDatabase().transaction(async (tx) => {
    const { member } = await rawCheckConversationAccess(
      tx,
      id,
      userId,
      true,
      true,
      false,
    );
    rawRequireChatManager(member);
    if (input.remove && member.role !== "owner")
      throw createServiceError(403, "owner_required");
    // Archive, rather than cascading away messages/reports. Content deletion is explicit.
    const [result] = await rawChatRows(
      tx.update(conversations).set({ ...(input.title != null ? { title: input.title } : {}),
        ...(input.remove || input.archived === true ? { archivedAt: sql`now()` } : input.archived === false ? { archivedAt: null } : {}),
        updatedAt: sql`now()`,
      }).where(eq(conversations.id, id)).returning({ id: conversations.id }),
    );
    if (input.remove || input.archived)
      await tx.update(calls).set({ state: "ended", endedAt: sql`now()` }).where(and(eq(calls.conversationId, id), inArray(calls.state, ["ringing", "active"])));
    await rawAppendChatEvent(tx, id, userId, "conversation.updated", id);
    return result;
  });
}
export async function rawListChatMembers(id: string, userId: string) {
  await rawCheckConversationAccess(getDatabase(), id, userId);
  return rawChatRows(
    getDatabase().select({ userId: members.userId, role: members.role, leftAt: members.leftAt, joinedAt: members.joinedAt, name: users.name })
      .from(members).innerJoin(users, eq(users.id, members.userId)).where(eq(members.conversationId, id)).orderBy(asc(members.joinedAt), asc(members.userId)),
  );
}
export async function rawArchiveChatConversation(
  id: string,
  userId: string,
) {
  return rawChangeChatConversation(id, userId, { remove: true });
}
export async function rawChangeChatMember(
  id: string,
  actor: string,
  target: string,
  operation: "add" | "role" | "remove",
  role: "owner" | "admin" | "member" = "member",
) {
  return getDatabase().transaction(async (tx) => {
    const { member, conversation } = await rawCheckConversationAccess(
      tx,
      id,
      actor,
      true,
      true,
      false,
    );
    if (conversation.type === "direct")
      throw createServiceError(409, "direct_members_are_fixed");
    const [existing] = await rawChatRows<ChatMembership>(
      tx.select(rawChatFields(members)).from(members).where(and(eq(members.conversationId, id), eq(members.userId, target), isNull(members.leftAt))),
    );
    const selfLeave = operation === "remove" && actor === target;
    if (
      !selfLeave &&
      !canManageMember(
        member.role,
        existing?.role ?? "member",
        operation === "remove" ? undefined : role,
      )
    )
      throw createServiceError(403, "member_change_forbidden");
    if (existing?.role === "owner") {
      if (operation !== "role" || role !== "owner")
        throw createServiceError(409, "transfer_ownership_first");
    }
    if (operation === "add") {
      if (role === "owner")
        throw createServiceError(409, "use_ownership_transfer");
      const [user] = await rawChatRows(
        tx.select({ id: users.id }).from(users).where(and(eq(users.id, target), eq(users.status, "active"))),
      );
      if (!user) throw createServiceError(404, "user_not_found");
      const [blocked] = await rawChatRows(
        tx.select({ id: blocks.userId }).from(blocks).where(or(and(eq(blocks.userId, target), eq(blocks.targetId, actor)), and(eq(blocks.userId, actor), eq(blocks.targetId, target)))),
      );
      if (blocked) throw createServiceError(403, "communication_blocked");
      const [count] = await rawChatRows(
        tx.select({ n: sqlCount() }).from(members).where(and(eq(members.conversationId, id), isNull(members.leftAt))),
      );
      if (!existing && Number(count?.n) >= 100)
        throw createServiceError(409, "member_limit");
      await tx.insert(members).values({ conversationId: id, userId: target, role }).onConflictDoUpdate({ target: [members.conversationId, members.userId], set: {
        role, joinedAt: sql`case when ${members.leftAt} is null then ${members.joinedAt} else now() end`, leftAt: null, lastReadMessageId: null, updatedAt: sql`now()`,
      } });
    } else {
      if (!existing) throw createServiceError(404, "member_not_found");
      if (role === "owner" && operation === "role") {
        if (member.role !== "owner" || target === actor)
          throw createServiceError(403, "ownership_transfer_forbidden");
        await tx.update(members).set({ role: "admin" }).where(and(eq(members.conversationId, id), eq(members.userId, actor)));
      }
      await tx.update(members).set({ ...(operation === "role" ? { role } : {}), ...(operation === "remove" ? { leftAt: sql`now()` } : {}), updatedAt: sql`now()` })
        .where(and(eq(members.conversationId, id), eq(members.userId, target)));
    }
    await tx.update(calls).set({ state: "ended", endedAt: sql`now()` }).where(and(eq(calls.conversationId, id), inArray(calls.state, ["ringing", "active"])));
    await rawAppendChatEvent(tx, id, actor, "member.updated", target);
    return {
      conversationId: id,
      userId: target,
      role,
      leftAt: operation === "remove" ? new Date() : null,
    };
  });
}
export async function rawSetChatMute(
  id: string,
  userId: string,
  until: Date | null,
) {
  return getDatabase().transaction(async (tx) => {
    await rawCheckConversationAccess(tx, id, userId, true, true, false);
    await tx.update(members).set({ mutedUntil: until, updatedAt: sql`now()` }).where(and(eq(members.conversationId, id), eq(members.userId, userId)));
    return { mutedUntil: until };
  });
}
export async function rawSetChatBlock(
  actor: string,
  target: string,
  blocked: boolean,
) {
  if (actor === target) throw createServiceError(400, "cannot_block_self");
  return getDatabase().transaction(async (tx) => {
    await tx.select({ id: conversations.id }).from(conversations).where(and(
      exists(tx.select({ id: members.userId }).from(members).where(and(eq(members.conversationId, conversations.id), eq(members.userId, actor), isNull(members.leftAt)))),
      exists(tx.select({ id: members.userId }).from(members).where(and(eq(members.conversationId, conversations.id), eq(members.userId, target), isNull(members.leftAt)))),
    )).orderBy(asc(conversations.id)).for("update");
    if (blocked)
      await tx.insert(blocks).values({ userId: actor, targetId: target }).onConflictDoNothing();
    else
      await tx.delete(blocks).where(and(eq(blocks.userId, actor), eq(blocks.targetId, target)));
    if (blocked)
      await tx.update(calls).set({ state: "ended", endedAt: sql`now()` }).where(and(inArray(calls.state, ["ringing", "active"]), or(
        and(eq(calls.callerId, actor), eq(calls.calleeId, target)), and(eq(calls.callerId, target), eq(calls.calleeId, actor)),
      )));
    return { blocked, targetId: target };
  });
}
