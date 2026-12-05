import "server-only"
import { createHash } from "node:crypto"
import { and, asc, count as sqlCount, desc, eq, exists, gt, gte, inArray, isNull, max, or, sql } from "drizzle-orm"
import { messagesTable as messages, conversationsTable as conversations, conversationMembersTable as members, messageAttachmentsTable as attachments, messageReactionsTable as reactions, messageReceiptsTable as receipts, chatEventsTable as events, userTable as users } from "@/database/schema"
import { getDatabase } from "@/database"
import { rawAppendChatEvent, rawChatRows, rawChatMessageFields, rawCheckConversationAccess, rawCheckMessageAccess, type ChatTransaction } from "@/models/index"
import { type ChatMessageRecord, type chatPageSchema, type sendChatMessageSchema } from "@/schemas/chat-domain"
import { type z } from "@gorth-com/structure/cores/zod"
import { readChatCursor, writeChatCursor } from "@/utils/chat-policy"
import { createServiceError } from "@/utils/service"
import { rawInspectChatAsset } from "@/services/chat-media"
import { chatSearchResultSchema } from "@/schemas/chat-platform"
import { rawChatPlatformRequest } from "@/services/chat-platform"

export async function rawGetChatMessage(
  messageId: string,
  userId: string,
  tx = getDatabase() as Pick<ChatTransaction, "select">,
) {
  const [result] = await rawChatRows<ChatMessageRecord>(
    tx.select(rawChatMessageFields(tx)).from(messages).leftJoin(users, eq(users.id, messages.senderId))
      .innerJoin(members, and(eq(members.conversationId, messages.conversationId), eq(members.userId, userId), isNull(members.leftAt)))
      .where(and(eq(messages.id, messageId), gte(messages.createdAt, members.joinedAt))),
  );
  if (!result) throw createServiceError(404, "message_not_found");
  return result;
}

export function rawGetChatAttachmentById(id: string) {
  return rawChatRows(getDatabase().select({ id: attachments.id, message_id: attachments.messageId, media_asset_id: attachments.mediaAssetId,
    file_name: attachments.fileName, file_url: attachments.fileUrl, mime_type: attachments.mimeType, size_bytes: attachments.sizeBytes, metadata: attachments.metadata, created_at: attachments.createdAt,
  }).from(attachments).where(eq(attachments.id, id)));
}
export async function rawListChatMessages(
  conversationId: string,
  userId: string,
  input: z.infer<typeof chatPageSchema>,
) {
  await rawCheckConversationAccess(getDatabase(), conversationId, userId);
  const [watermark] = await rawChatRows<{ cursor: string }>(
    getDatabase().select({ cursor: sql<string>`coalesce(${max(events.sequence)},0)::text` }).from(events).where(eq(events.conversationId, conversationId)),
  );
  let cursor;
  try {
    cursor = readChatCursor(input.before);
  } catch {
    throw createServiceError(400, "invalid_message_cursor");
  }
  const rows = await rawChatRows<
    ChatMessageRecord & { cursorCreatedAt: string }
  >(getDatabase().select({ ...rawChatMessageFields(getDatabase()), cursorCreatedAt: sql<string>`to_char(${messages.createdAt},'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')` })
    .from(messages).leftJoin(users, eq(users.id, messages.senderId))
    .innerJoin(members, and(eq(members.conversationId, messages.conversationId), eq(members.userId, userId), isNull(members.leftAt)))
    .where(and(eq(messages.conversationId, conversationId), gte(messages.createdAt, members.joinedAt),
      cursor ? sql`(${messages.createdAt},${messages.id}) < (${cursor.createdAt}::timestamp,${cursor.id}::uuid)` : undefined,
      input.q ? and(isNull(messages.deletedAt), sql`position(lower(${input.q}) in lower(${messages.content}))>0`) : undefined,
    )).orderBy(desc(messages.createdAt), desc(messages.id)).limit(input.limit + 1));
  const hasMore = rows.length > input.limit;
  const data = rows.slice(0, input.limit).reverse();
  return {
    data,
    eventCursor: watermark?.cursor ?? "0",
    pagination: {
      hasMore,
      nextCursor:
        hasMore && data[0]
          ? writeChatCursor({
              createdAt: data[0].cursorCreatedAt,
              id: data[0].id,
            })
          : null,
    },
  };
}
export async function rawSendChatMessage(
  conversationId: string,
  userId: string,
  externalUserId: string,
  input: z.infer<typeof sendChatMessageSchema>,
) {
  const assetIds = [...new Set(input.assetIds)].sort();
  const fingerprint = createHash("sha256")
    .update(JSON.stringify([input.content, assetIds]))
    .digest("hex");
  await rawCheckConversationAccess(getDatabase(), conversationId, userId);
  const [prior] = await rawChatRows(
    getDatabase().select({ id: messages.id, metadata: messages.metadata }).from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.senderId, userId), eq(messages.clientMessageId, input.clientMessageId))),
  );
  if (prior) {
    if (
      (prior.metadata as Record<string, unknown>)?.requestFingerprint !==
      fingerprint
    )
      throw createServiceError(409, "idempotency_conflict");
    return rawGetChatMessage(String(prior.id), userId);
  }
  // Ownership, privacy, ready status and resource binding are verified by Media.
  const assets = await Promise.all(
    assetIds.map((id) =>
      rawInspectChatAsset(id, conversationId, externalUserId),
    ),
  );
  return getDatabase().transaction(async (tx) => {
    await tx.select({ lock: sql`pg_advisory_xact_lock(hashtextextended(${"chat-send:" + userId},0))` }).from(sql`(values (1)) as lock_scope(value)`);
    await rawCheckConversationAccess(tx, conversationId, userId, true);
    const [existing] = await rawChatRows(
      tx.select({ id: messages.id, metadata: messages.metadata }).from(messages).where(and(eq(messages.conversationId, conversationId), eq(messages.senderId, userId), eq(messages.clientMessageId, input.clientMessageId))),
    );
    if (existing) {
      if (
        (existing.metadata as Record<string, unknown>)?.requestFingerprint !==
        fingerprint
      )
        throw createServiceError(409, "idempotency_conflict");
      return rawGetChatMessage(String(existing.id), userId, tx);
    }
    const [count] = await rawChatRows(
      tx.select({ n: sqlCount() }).from(messages).where(and(eq(messages.senderId, userId), gt(messages.createdAt, sql`now()-interval '1 minute'`))),
    );
    if (Number(count?.n) >= 30)
      throw createServiceError(429, "message_rate_limit");
    if (assetIds.length) {
      const bound = await rawChatRows(
        tx.select({ id: attachments.id }).from(attachments).where(inArray(attachments.mediaAssetId, assetIds)).limit(1),
      );
      if (bound.length) throw createServiceError(409, "asset_already_bound");
    }
    const [message] = await rawChatRows<{ id: string }>(
      tx.insert(messages).values({ conversationId, senderId: userId, content: input.content, type: assets.length ? "file" : "text", clientMessageId: input.clientMessageId, metadata: { requestFingerprint: fingerprint } }).returning({ id: messages.id }),
    );
    if (!message) throw createServiceError(500, "message_create_failed");
    for (const asset of assets)
      await tx.insert(attachments).values({ messageId: message.id, mediaAssetId: asset.id, fileName: asset.filename, fileUrl: "", mimeType: asset.contentType, sizeBytes: String(asset.size) });
    await tx.update(conversations).set({ updatedAt: sql`now()` }).where(eq(conversations.id, conversationId));
    await rawAppendChatEvent(
      tx,
      conversationId,
      userId,
      "message.created",
      message.id,
    );
    return rawGetChatMessage(message.id, userId, tx);
  });
}
export async function rawEditChatMessage(
  id: string,
  userId: string,
  content: string,
  version: number,
) {
  return getDatabase().transaction(async (tx) => {
    const { message } = await rawCheckMessageAccess(id, userId, tx, true);
    if (message.sender_id !== userId)
      throw createServiceError(403, "message_owner_required");
    if (message.deleted_at) throw createServiceError(409, "message_deleted");
    const [updated] = await rawChatRows(
      tx.update(messages).set({ content, version: sql`${messages.version}+1`, editedAt: sql`now()`, updatedAt: sql`now()` }).where(and(eq(messages.id, id), eq(messages.version, version))).returning({ id: messages.id }),
    );
    if (!updated) throw createServiceError(409, "message_version_conflict");
    await rawAppendChatEvent(
      tx,
      String(message.conversation_id),
      userId,
      "message.updated",
      id,
    );
    return rawGetChatMessage(id, userId, tx);
  });
}
export async function rawDeleteChatMessage(id: string, userId: string) {
  return getDatabase().transaction(async (tx) => {
    const { message } = await rawCheckMessageAccess(id, userId, tx, true);
    if (message.sender_id !== userId)
      throw createServiceError(403, "message_owner_required");
    if (!message.deleted_at) {
      await tx.update(messages).set({ content: "", metadata: {}, deletedAt: sql`now()`, updatedAt: sql`now()`, version: sql`${messages.version}+1` }).where(eq(messages.id, id));
      await rawAppendChatEvent(
        tx,
        String(message.conversation_id),
        userId,
        "message.deleted",
        id,
      );
    }
    return rawGetChatMessage(id, userId, tx);
  });
}
export async function rawReactChatMessage(
  id: string,
  userId: string,
  emoji: string,
  remove = false,
) {
  return getDatabase().transaction(async (tx) => {
    const { message } = await rawCheckMessageAccess(id, userId, tx, true);
    if (message.deleted_at) throw createServiceError(409, "message_deleted");
    if (remove)
      await tx.delete(reactions).where(and(eq(reactions.messageId, id), eq(reactions.userId, userId), eq(reactions.emoji, emoji)));
    else
      await tx.insert(reactions).values({ messageId: id, userId, emoji }).onConflictDoNothing();
    await rawAppendChatEvent(
      tx,
      String(message.conversation_id),
      userId,
      "reaction.updated",
      id,
    );
    return rawGetChatMessage(id, userId, tx);
  });
}
export async function rawAcknowledgeChatMessage(
  id: string,
  userId: string,
  status: "read" | "delivered",
) {
  return getDatabase().transaction(async (tx) => {
    const { message } = await rawCheckMessageAccess(id, userId, tx);
    // Lock for monotonic cross-device updates, including concurrent member removal.
    await rawCheckConversationAccess(
      tx,
      String(message.conversation_id),
      userId,
      true,
      true,
      false,
    );
    await tx.insert(receipts).values({ messageId: id, userId, status, deliveredAt: sql`now()`, readAt: status === "read" ? sql`now()` : null })
      .onConflictDoUpdate({ target: [receipts.messageId, receipts.userId], set: {
        status: sql`case when ${receipts.status}='read' then 'read'::message_delivery_status_enum else excluded.status end`,
        deliveredAt: sql`coalesce(${receipts.deliveredAt},now())`, readAt: sql`coalesce(${receipts.readAt},excluded.read_at)`, updatedAt: sql`now()`,
      } });
    if (status === "read")
      await tx.update(members).set({ lastReadMessageId: id, updatedAt: sql`now()` }).where(and(eq(members.conversationId, String(message.conversation_id)), eq(members.userId, userId),
        or(isNull(members.lastReadMessageId), exists(tx.select({ id: messages.id }).from(messages).where(and(eq(messages.id, members.lastReadMessageId), eq(messages.conversationId, members.conversationId),
          sql`(${messages.createdAt},${messages.id}) < (${message.created_at}::timestamp,${id}::uuid)`))))));
    await rawAppendChatEvent(
      tx,
      String(message.conversation_id),
      userId,
      "receipt.updated",
      id,
    );
    return { messageId: id, status };
  });
}
export async function rawReplayChatEvents(
  conversationId: string,
  userId: string,
  after: string,
) {
  const { member } = await rawCheckConversationAccess(
    getDatabase(),
    conversationId,
    userId,
  );
  return rawChatRows(
    getDatabase().select({ sequence: sql<string>`${events.sequence}::text`, id: events.id, type: events.type, entityId: events.entityId, createdAt: events.createdAt })
      .from(events).where(and(eq(events.conversationId, conversationId), gt(events.sequence, BigInt(after)), gte(events.createdAt, member.joined_at))).orderBy(asc(events.sequence)).limit(100),
  );
}

export async function rawSearchChatMessages(
  conversationId: string,
  userId: string,
  query: string,
  limit: number
) {
  const { member } = await rawCheckConversationAccess(
    getDatabase(),
    conversationId,
    userId
  )
  const result = chatSearchResultSchema.parse(
    await rawChatPlatformRequest("discovery", "/discovery/chat/search", "POST", {
      conversationId,
      query,
      joinedAfter: new Date(member.joined_at).toISOString(),
      limit,
    })
  )
  if (!result.data.length) return []
  const allowed = await rawChatRows<{ id: string }>(
    getDatabase().select({ id: messages.id }).from(messages)
      .innerJoin(members, and(eq(members.conversationId, messages.conversationId), eq(members.userId, userId), isNull(members.leftAt)))
      .where(and(eq(messages.conversationId, conversationId), gte(messages.createdAt, members.joinedAt), isNull(messages.deletedAt),
        inArray(messages.id, result.data.map((row) => row.resourceId)), sql`position(lower(${query}) in lower(${messages.content}))>0`))
      .orderBy(desc(messages.createdAt), desc(messages.id)).limit(limit)
  )
  return Promise.all(allowed.map((row) => rawGetChatMessage(row.id, userId)))
}
