import "server-only"
import { randomUUID } from "node:crypto"
import { and, asc, desc, eq, gte, isNull, lt, lte, ne, notExists, or, sql } from "drizzle-orm"
import { rawChatRows, rawChatFields, rawCheckConversationAccess, rawRequireChatManager } from "@/models/index"
import { chatDeliveriesTable as deliveries, chatEventsTable as events, conversationMembersTable as members, messagesTable as messages, chatBlocksTable as blocks, userTable as users } from "@/database/schema"
import { getDatabase } from "@/database"
import { rawChatPlatformRequest } from "@/services/chat-platform"
import { rawPublishConversationEvent } from "@/services/realtime"
import { appUrl } from "@/utils/environment"
import { createServiceError } from "@/utils/service"

interface Delivery extends Record<string, unknown> {
  event_id: string;
  destination: string;
  attempts: number;
  id: string;
  conversation_id: string;
  actor_id: string;
  entity_id: string;
  type: string;
  created_at: Date;
  sequence: string;
}

export function rawMarkRealtimeChatDelivered(eventId: string, lease: string) {
  return getDatabase().update(deliveries).set({ deliveredAt: sql`clock_timestamp()`, leaseToken: null, leaseUntil: null, lastError: null })
    .where(and(eq(deliveries.eventId, eventId), eq(deliveries.destination, "realtime"), eq(deliveries.leaseToken, lease))).returning({ event_id: deliveries.eventId });
}

function deliveryErrorCode(error: unknown) {
  if (error instanceof Error && "code" in error) {
    switch (error.code) {
      case "backend_grant_rejected":
      case "platform_request_failed": {
        const status = "upstreamStatus" in error ? error.upstreamStatus : undefined;
        const upstreamCode = "upstreamCode" in error ? error.upstreamCode : undefined;
        return typeof status === "number" && Number.isInteger(status) &&
          status >= 300 && status <= 599
          ? [error.code, status, upstreamCode].filter(Boolean).join("_")
          : error.code;
      }
      case "backend_grant_transport_failed":
      case "backend_grant_unavailable":
      case "platform_transport_failed":
      case "platform_not_configured":
      case "invalid_platform_origin":
        return error.code;
    }
  }
  return "upstream_unavailable";
}

export async function rawNextChatDeliveryDelay(): Promise<number | null> {
  const [row] = await getDatabase().select({ delay: sql<number | null>`extract(epoch from (min(greatest(${deliveries.availableAt},coalesce(${deliveries.leaseUntil},${deliveries.availableAt})))-clock_timestamp()))*1000` })
    .from(deliveries).where(and(isNull(deliveries.deliveredAt), lt(deliveries.attempts, 20)));
  return row?.delay == null ? null : Math.max(0, Number(row.delay));
}
export async function rawDispatchChatEvents(
  onlyEventId?: string,
  destination?: "realtime",
) {
  const lease = randomUUID();
  const db = getDatabase();
  const selected = db.$with("selected_deliveries").as(
    db.select({ eventId: deliveries.eventId, destination: deliveries.destination })
      .from(deliveries).innerJoin(events, eq(events.id, deliveries.eventId)).where(and(
        isNull(deliveries.deliveredAt), lt(deliveries.attempts, 20), lte(deliveries.availableAt, sql`clock_timestamp()`),
        or(isNull(deliveries.leaseUntil), lte(deliveries.leaseUntil, sql`clock_timestamp()`)),
        onlyEventId ? eq(events.id, onlyEventId) : undefined, destination ? eq(deliveries.destination, destination) : undefined,
      )).orderBy(asc(events.sequence), asc(deliveries.destination)).limit(12).for("update", { of: deliveries, skipLocked: true }),
  );
  const leased = db.$with("leased_deliveries").as(
    db.update(deliveries).set({ leaseToken: lease, leaseUntil: sql`clock_timestamp()+interval '180 seconds'`, attempts: sql`${deliveries.attempts}+1` })
      .from(selected).where(and(eq(deliveries.eventId, selected.eventId), eq(deliveries.destination, selected.destination)))
      .returning({ eventId: deliveries.eventId, destination: deliveries.destination, attempts: deliveries.attempts }),
  );
  const jobs = await rawChatRows<Delivery>(db.with(selected, leased).select({
    event_id: leased.eventId, destination: leased.destination, attempts: leased.attempts,
    ...rawChatFields(events), sequence: sql<string>`${events.sequence}::text`,
  }).from(leased).innerJoin(events, eq(events.id, leased.eventId)));
  let delivered = 0,
    failed = 0;
  const failures: Record<string, number> = {};
  await Promise.all(
    jobs.map(async (job) => {
      try {
        if (job.destination === "realtime") {
          await rawPublishConversationEvent(job.event_id, lease);
          delivered++;
          return;
        } else if (job.destination === "notification") {
          const recipients = await rawChatRows(
            getDatabase().select({ external_user_id: users.externalUserId, name: users.name, email: users.email }).from(members)
              .innerJoin(users, eq(users.id, members.userId)).innerJoin(messages, eq(messages.id, job.entity_id))
              .where(and(eq(members.conversationId, job.conversation_id), ne(members.userId, job.actor_id), isNull(members.leftAt),
                or(isNull(members.mutedUntil), lt(members.mutedUntil, sql`now()`)), isNull(messages.deletedAt), gte(messages.createdAt, members.joinedAt),
                notExists(getDatabase().select({ id: blocks.userId }).from(blocks).where(or(
                  and(eq(blocks.userId, members.userId), eq(blocks.targetId, job.actor_id)), and(eq(blocks.targetId, members.userId), eq(blocks.userId, job.actor_id)),
                ))))),
          );
          const sendRecipient = async (recipient: Record<string, unknown>) =>
            await rawChatPlatformRequest(
              "notification",
              "/notification/event",
              "POST",
              {
                recipientExternalUserId: recipient.external_user_id,
                recipientProfile: {
                  name: recipient.name,
                  email: recipient.email,
                },
                deduplicationKey: job.id + ":" + recipient.external_user_id,
                type: "chat.message",
                title: "New message",
                body: "Open GorCer to read your message.",
                actionUrl: new URL("/chat/" + job.conversation_id, appUrl).href,
                resourceType: "conversation",
                resourceId: job.conversation_id,
                channels: ["email", "push", "web_push"],
                payload: {},
              },
            );
          let nextRecipient = 0;
          let failure: { error: unknown } | undefined;
          await Promise.all(
            Array.from({ length: Math.min(8, recipients.length) }, async () => {
              while (!failure && nextRecipient < recipients.length) {
                const recipient = recipients[nextRecipient++]!;
                try {
                  await sendRecipient(recipient);
                } catch (error) {
                  failure ??= { error };
                }
              }
            }),
          );
          if (failure) throw failure.error;
        } else if (job.destination === "insight") {
          await rawChatPlatformRequest("insight", "/insight/chat/event", "POST", {
            idempotencyKey: job.id,
            name: job.type,
            resourceId: job.entity_id,
            conversationId: job.conversation_id,
            occurredAt: job.created_at,
          });
        } else if (job.destination === "discovery") {
          // Retried jobs always publish the latest version, not stale event content.
          const [snapshot] = await rawChatRows(
            getDatabase().select({ ...rawChatFields(messages), event_id: events.id, sequence: sql<string>`${events.sequence}::text` }).from(messages)
              .innerJoin(events, eq(events.entityId, messages.id)).where(and(eq(messages.id, job.entity_id),
                or(eq(events.type, "message.created"), eq(events.type, "message.updated"), eq(events.type, "message.deleted"))))
              .orderBy(desc(events.sequence)).limit(1),
          );
          if (snapshot)
            await rawChatPlatformRequest("discovery", "/discovery/sync", "POST", [
              {
                id: snapshot.event_id,
                resourceType: "message",
                resourceId: job.entity_id,
                revision: Number(snapshot.sequence),
                operation: snapshot.deleted_at ? "delete" : "upsert",
                ...(!snapshot.deleted_at
                  ? {
                      document: {
                        title: "Message",
                        content: snapshot.content,
                        visibility: "private",
                        facets: { conversationId: [job.conversation_id] },
                        sourceCreatedAt: new Date(
                          String(snapshot.created_at),
                        ).toISOString(),
                        sourceUpdatedAt: new Date(
                          String(snapshot.updated_at),
                        ).toISOString(),
                      },
                    }
                  : {}),
              },
            ]);
        }
        await getDatabase().update(deliveries).set({ deliveredAt: sql`clock_timestamp()`, leaseToken: null, leaseUntil: null, lastError: null })
          .where(and(eq(deliveries.eventId, job.event_id), eq(deliveries.destination, job.destination), eq(deliveries.leaseToken, lease)));
        delivered++;
      } catch (error) {
        const code = deliveryErrorCode(error);
        const retryAfter = error instanceof Error && "retryAfterSeconds" in error &&
          typeof error.retryAfterSeconds === "number" ? error.retryAfterSeconds : 0;
        const delay = Math.max(retryAfter, Math.min(3600, 2 ** Math.min(job.attempts, 12)));
        await getDatabase().update(deliveries).set({ availableAt: sql`clock_timestamp()+${delay}*interval '1 second'`, leaseToken: null, leaseUntil: null, lastError: code })
          .where(and(eq(deliveries.eventId, job.event_id), eq(deliveries.destination, job.destination), eq(deliveries.leaseToken, lease)));
        const key = `${job.destination}:${code}`;
        failures[key] = (failures[key] ?? 0) + 1;
        failed++;
      }
    }),
  );
  if (failed) console.warn("[background] chat_delivery_failed", failures);
  return { claimed: jobs.length, delivered, failed };
}

export async function rawChatDeliveryStatus(
  conversationId: string,
  actorId: string
) {
  const { member } = await rawCheckConversationAccess(
    getDatabase(),
    conversationId,
    actorId
  )
  rawRequireChatManager(member)
  return rawChatRows(
    getDatabase().select({ id: events.id, type: events.type, destination: deliveries.destination, attempts: deliveries.attempts, deliveredAt: deliveries.deliveredAt, lastError: deliveries.lastError })
      .from(events).innerJoin(deliveries, eq(deliveries.eventId, events.id)).where(eq(events.conversationId, conversationId)).orderBy(desc(events.sequence)).limit(100)
  )
}
export async function rawRetryChatDelivery(
  conversationId: string,
  actorId: string,
  eventId: string
) {
  return getDatabase().transaction(async (tx) => {
    const { member } = await rawCheckConversationAccess(
      tx,
      conversationId,
      actorId,
      true,
      true,
      false
    )
    rawRequireChatManager(member)
    const rows = await rawChatRows(
      tx.update(deliveries).set({ attempts: 0, availableAt: sql`clock_timestamp()`, lastError: null, leaseToken: null, leaseUntil: null }).from(events)
        .where(and(eq(events.id, deliveries.eventId), eq(events.id, eventId), eq(events.conversationId, conversationId), isNull(deliveries.deliveredAt),
          or(isNull(deliveries.leaseUntil), lte(deliveries.leaseUntil, sql`clock_timestamp()`)))).returning({ destination: deliveries.destination }),
    )
    if (!rows.length) throw createServiceError(409, "delivery_not_retryable")
    return { retried: rows.length }
  })
}
