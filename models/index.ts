import "server-only"
import { and, eq, getColumns, isNull, max, or, sql } from "drizzle-orm"
import type { PgColumn, PgTable } from "drizzle-orm/pg-core"
import { chatBlocksTable as blocks, chatDeliveriesTable as deliveries, chatEventsTable as events, conversationMembersTable as members, conversationsTable as conversations, messagesTable as messages, messageAttachmentsTable as attachments, messageReactionsTable as reactions, messageReceiptsTable as receipts, userTable as users } from "@/database/schema"
import { getDatabase, type Database } from "@/database"
import { createServiceError } from "@/utils/service"
import { type ChatMembership } from "@/schemas/chat-domain"
import { recordRealtimeMutation } from "@/lib/realtime/mutation"
import { measureRequest } from "@/utils/server/timing"

export type ChatTransaction = Parameters<
  Parameters<Database["transaction"]>[0]
>[0];

export function rawChatFields(table: PgTable): Record<string, PgColumn> {
  return Object.fromEntries(Object.values(getColumns(table)).map((column) => [column.name, column]));
}

export function rawChatMessageFields(database: Pick<Database, "select">, details = true) {
  const sync = database.select({ value: max(events.sequence) }).from(events).where(eq(events.entityId, messages.id));
  const attachmentRows = database.select({ value: sql`json_agg(json_build_object('id',${attachments.id},'fileName',${attachments.fileName},'mimeType',${attachments.mimeType},'sizeBytes',${attachments.sizeBytes},'fileUrl','/chat/attachment/'||${attachments.id}||'/download'))` })
    .from(attachments).where(eq(attachments.messageId, messages.id));
  const reactionRows = database.select({ value: sql`json_agg(json_build_object('id',${reactions.id},'userId',${reactions.userId},'emoji',${reactions.emoji}))` })
    .from(reactions).where(eq(reactions.messageId, messages.id));
  const receiptRows = database.select({ value: sql`json_agg(json_build_object('userId',${receipts.userId},'status',${receipts.status}))` })
    .from(receipts).where(eq(receipts.messageId, messages.id));
  return {
    id: messages.id, conversationId: sql<string>`${messages.conversationId}`.as("conversationId"),
    syncVersion: sql<string>`coalesce((${sync}),0)::text`.as("syncVersion"), clientMessageId: sql<string | null>`${messages.clientMessageId}`.as("clientMessageId"), version: messages.version,
    content: sql<string>`case when ${messages.deletedAt} is null then ${messages.content} else '' end`.as("content"), type: messages.type,
    metadata: sql`case when ${messages.deletedAt} is null then ${messages.metadata}-'requestFingerprint' else '{}'::jsonb end`.as("metadata"),
    editedAt: sql<string>`to_char(${messages.editedAt},'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.as("editedAt"),
    deletedAt: sql<string>`to_char(${messages.deletedAt},'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.as("deletedAt"),
    createdAt: sql<string>`to_char(${messages.createdAt},'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.as("createdAt"),
    updatedAt: sql<string>`to_char(${messages.updatedAt},'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')`.as("updatedAt"),
    user: sql`json_build_object('id',coalesce(${users.externalUserId},${messages.senderId}::text,''),'name',coalesce(${users.name},'Deleted user'),'email',null)`.as("user"),
    ...(details ? {
      attachments: sql`case when ${messages.deletedAt} is not null then '[]'::json else coalesce((${attachmentRows}),'[]'::json) end`,
      reactions: sql`coalesce((${reactionRows}),'[]'::json)`, receipts: sql`coalesce((${receiptRows}),'[]'::json)`,
    } : {}),
  };
}

export async function rawChatRows<T extends Record<string, unknown> = Record<string, unknown>>(
  query: PromiseLike<unknown>,
): Promise<T[]> {
  return await measureRequest("chat_db", async () => await query) as T[];
}

export function rawCheckCurrentConversationAccess(conversationId: string, userId: string) {
  return rawCheckConversationAccess(getDatabase(), conversationId, userId);
}

export async function rawCheckConversationAccess(
  tx: ChatTransaction | Database,
  conversationId: string,
  userId: string,
  write = false,
  allowArchived = false,
  communication = true,
) {
  // Every mutation locks the conversation before checking membership. Removal and
  // writes serialize on the same row, so an old controller check cannot race a kick.
  let conversationQuery = tx.select({ id: conversations.id, type: conversations.type, archived_at: conversations.archivedAt })
    .from(conversations).where(eq(conversations.id, conversationId)).$dynamic();
  if (write) conversationQuery = conversationQuery.for("update");
  const [conversation] = await rawChatRows(conversationQuery);
  if (!conversation) throw createServiceError(404, "conversation_not_found");
  const [member] = await rawChatRows<ChatMembership>(
    tx.select(rawChatFields(members)).from(members).where(and(eq(members.conversationId, conversationId), eq(members.userId, userId), isNull(members.leftAt))),
  );
  if (!member) throw createServiceError(403, "conversation_forbidden");
  if (write && conversation.archived_at && !allowArchived)
    throw createServiceError(409, "conversation_archived");
  if (write && communication) {
    const [blocked] = await rawChatRows(
      tx.select({ id: blocks.userId }).from(blocks).innerJoin(members,
        and(eq(members.conversationId, conversationId), isNull(members.leftAt)))
        .where(or(and(eq(blocks.userId, userId), eq(blocks.targetId, members.userId)), and(eq(blocks.targetId, userId), eq(blocks.userId, members.userId)))).limit(1),
    );
    if (blocked) throw createServiceError(403, "communication_blocked");
  }
  return { conversation, member };
}

export function rawRequireChatManager(member: ChatMembership) {
  if (!["owner", "admin"].includes(member.role))
    throw createServiceError(403, "conversation_manager_required");
}

export async function rawCheckMessageAccess(
  messageId: string,
  userId: string,
  tx: ChatTransaction | Database = getDatabase(),
  write = false,
) {
  let [message] = await rawChatRows(
    tx.select(rawChatFields(messages)).from(messages).where(eq(messages.id, messageId)),
  );
  if (!message) throw createServiceError(404, "message_not_found");
  const access = await rawCheckConversationAccess(
    tx,
    String(message.conversation_id),
    userId,
    write,
  );
  if (write) {
    const [current] = await rawChatRows(
      tx.select(rawChatFields(messages)).from(messages).where(eq(messages.id, messageId)),
    );
    if (!current) throw createServiceError(404, "message_not_found");
    message = current;
  }
  if (new Date(String(message.created_at)) < new Date(access.member.joined_at))
    throw createServiceError(404, "message_not_found");
  return { ...access, message };
}

export async function rawAppendChatEvent(
  tx: ChatTransaction,
  conversationId: string,
  actorId: string,
  type: string,
  entityId: string,
) {
  const destinations = [
    "realtime",
    "insight",
    ...(type === "message.created" ? ["notification"] : []),
    ...(type.startsWith("message.") ? ["discovery"] : []),
  ];
  const insertedEvent = tx.$with("inserted_event").as(
    tx.insert(events).values({ conversationId, actorId, type, entityId }).returning({ id: events.id }),
  );
  const destinationRows = sql`(values ${sql.join(destinations.map(
    (destination) => sql`(${destination}::text)`,
  ), sql`, `)}) as target(destination)`;
  const insertedDeliveries = tx.$with("inserted_deliveries").as(
    tx.insert(deliveries).select(
      tx.select({ eventId: insertedEvent.id, destination: sql<string>`target.destination`.as("destination") })
        .from(insertedEvent).crossJoin(destinationRows),
    ).returning({ eventId: deliveries.eventId }),
  );
  const [event] = await rawChatRows<{ id: string }>(
    tx.with(insertedEvent, insertedDeliveries).select({ id: insertedEvent.id }).from(insertedEvent),
  );
  if (!event) throw createServiceError(500, "event_create_failed");
  recordRealtimeMutation(conversationId);
  return event.id;
}
