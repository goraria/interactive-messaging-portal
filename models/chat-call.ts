import "server-only";
import { and, asc, count as sqlCount, desc, eq, gt, inArray, isNull, lt, ne, notExists, or, sql } from "drizzle-orm";
import { chatCallsTable as calls, chatSignalsTable as signals, chatBlocksTable as blocks, conversationMembersTable as members } from "@/database/schema";
import { getDatabase } from "@/database";
import { rawChatRows, rawChatFields, rawCheckConversationAccess, rawAppendChatEvent } from "@/models/index"
import { createServiceError } from "@/utils/service";
import { chatIceServersJson } from "@/utils/environment";
import type { callSignalSchema } from "@/schemas/chat-domain";
import type { z } from "@gorth-com/structure/cores/zod";

const callSummary = { id: calls.id, conversationId: calls.conversationId, callerId: calls.callerId,
  calleeId: calls.calleeId, kind: calls.kind, state: calls.state, expiresAt: calls.expiresAt,
  createdAt: calls.createdAt, endedAt: calls.endedAt };

export async function rawListChatCalls(
  conversationId: string,
  userId: string,
) {
  await rawCheckConversationAccess(getDatabase(), conversationId, userId);
  return rawChatRows(
    getDatabase().select(callSummary).from(calls).where(and(eq(calls.conversationId, conversationId),
      or(eq(calls.callerId, userId), eq(calls.calleeId, userId)))).orderBy(desc(calls.createdAt), desc(calls.id)).limit(30),
  );
}
export async function rawIncomingChatCalls(
  userId: string,
  conversationId?: string,
) {
  return rawChatRows(
    getDatabase().select(callSummary).from(calls).innerJoin(members, and(eq(members.conversationId, calls.conversationId),
      eq(members.userId, userId), isNull(members.leftAt))).where(and(eq(calls.calleeId, userId),
      conversationId ? eq(calls.conversationId, conversationId) : undefined, eq(calls.state, "ringing"), gt(calls.expiresAt, sql`now()`),
      notExists(getDatabase().select({ id: blocks.userId }).from(blocks).where(or(
        and(eq(blocks.userId, calls.callerId), eq(blocks.targetId, calls.calleeId)),
        and(eq(blocks.targetId, calls.callerId), eq(blocks.userId, calls.calleeId)),
      ))))).orderBy(desc(calls.createdAt)).limit(10),
  );
}
export async function rawStartChatCall(
  conversationId: string,
  userId: string,
  kind: "audio" | "video",
  clientId: string,
) {
  return getDatabase().transaction(async (tx) => {
    await tx.select({ lock: sql`pg_advisory_xact_lock(hashtextextended(${"chat-call:" + userId},0))` }).from(sql`(values (1)) as lock_scope(value)`);
    const { conversation } = await rawCheckConversationAccess(
      tx,
      conversationId,
      userId,
      true,
    );
    if (conversation.type !== "direct")
      throw createServiceError(409, "direct_calls_only");
    const [existing] = await rawChatRows(
      tx.select(rawChatFields(calls)).from(calls).where(and(eq(calls.callerId, userId), eq(calls.clientId, clientId))),
    );
    if (existing) {
      if (existing.conversation_id !== conversationId || existing.kind !== kind)
        throw createServiceError(409, "idempotency_conflict");
      return { id: existing.id };
    }
    const peers = await rawChatRows(
      tx.select({ user_id: members.userId }).from(members).where(and(eq(members.conversationId, conversationId), isNull(members.leftAt), ne(members.userId, userId))),
    );
    if (peers.length !== 1)
      throw createServiceError(409, "call_peer_unavailable");
    await tx.update(calls).set({ state: sql`case when ${calls.state}='ringing' then 'missed' else 'ended' end`, endedAt: sql`now()` })
      .where(and(eq(calls.conversationId, conversationId), inArray(calls.state, ["ringing", "active"]), lt(calls.expiresAt, sql`now()`)));
    const [live] = await rawChatRows(
      tx.select({ id: calls.id }).from(calls).where(and(eq(calls.conversationId, conversationId), inArray(calls.state, ["ringing", "active"]))),
    );
    if (live) throw createServiceError(409, "call_in_progress");
    const [recent] = await rawChatRows(
      tx.select({ n: sqlCount() }).from(calls).where(and(eq(calls.callerId, userId), gt(calls.createdAt, sql`now()-interval '1 minute'`))),
    );
    if (Number(recent?.n) >= 5)
      throw createServiceError(429, "call_rate_limit");
    const [call] = await rawChatRows<{ id: string }>(
      tx.insert(calls).values({ conversationId, callerId: userId, calleeId: String(peers[0]!.user_id), clientId, kind }).returning({ id: calls.id }),
    );
    if (!call) throw createServiceError(500, "call_create_failed");
    await rawAppendChatEvent(
      tx,
      conversationId,
      userId,
      "call.created",
      call.id,
    );
    return call;
  });
}
export async function rawSignalChatCall(
  callId: string,
  userId: string,
  input: z.infer<typeof callSignalSchema>,
) {
  return getDatabase().transaction(async (tx) => {
    const [call] = await rawChatRows(
      tx.select(rawChatFields(calls)).from(calls).where(eq(calls.id, callId)),
    );
    if (!call || ![call.caller_id, call.callee_id].includes(userId))
      throw createServiceError(404, "call_not_found");
    await rawCheckConversationAccess(
      tx,
      String(call.conversation_id),
      userId,
      true,
    );
    const [current] = await rawChatRows(
      tx.select(rawChatFields(calls)).from(calls).where(eq(calls.id, callId)).for("update"),
    );
    if (!current) throw createServiceError(404, "call_not_found");
    const [prior] = await rawChatRows(
      tx.select({ kind: signals.kind, payload: signals.payload }).from(signals).where(and(eq(signals.callId, callId), eq(signals.senderId, userId), eq(signals.clientId, input.clientId))),
    );
    if (prior) {
      if (prior.kind !== input.kind || prior.payload !== input.payload)
        throw createServiceError(409, "idempotency_conflict");
      return { id: callId };
    }
    if (
      !["ringing", "active"].includes(String(current.state)) ||
      new Date(String(current.expires_at)) <= new Date()
    )
      throw createServiceError(409, "call_ended");
    if (
      ["accept", "reject", "answer"].includes(input.kind) &&
      userId !== current.callee_id
    )
      throw createServiceError(403, "callee_required");
    if (input.kind === "offer" && userId !== current.caller_id)
      throw createServiceError(403, "caller_required");
    if (input.kind === "answer" && current.state !== "active")
      throw createServiceError(409, "call_not_accepted");
    const [count] = await rawChatRows(
      tx.select({ n: sqlCount() }).from(signals).where(eq(signals.callId, callId)),
    );
    if (Number(count?.n) >= 1000) throw createServiceError(429, "signal_limit");
    await tx.insert(signals).values({ callId, senderId: userId, clientId: input.clientId, kind: input.kind, payload: input.payload });
    if (input.kind === "accept")
      await tx.update(calls).set({ state: "active", expiresAt: sql`now()+interval '2 hours'` }).where(and(eq(calls.id, callId), eq(calls.state, "ringing")));
    if (["reject", "end"].includes(input.kind))
      await tx.update(calls).set({ state: input.kind === "reject" ? "rejected" : "ended", endedAt: sql`now()` }).where(eq(calls.id, callId));
    await rawAppendChatEvent(
      tx,
      String(call.conversation_id),
      userId,
      "call.updated",
      callId,
    );
    return { id: callId };
  });
}
export async function rawListChatSignals(
  callId: string,
  userId: string,
  after: string,
) {
  const [call] = await rawChatRows(
    getDatabase().select(rawChatFields(calls)).from(calls).where(and(eq(calls.id, callId), or(eq(calls.callerId, userId), eq(calls.calleeId, userId)))),
  );
  if (!call) throw createServiceError(404, "call_not_found");
  await rawCheckConversationAccess(
    getDatabase(),
    String(call.conversation_id),
    userId,
    true,
  );
  if (
    new Date(String(call.expires_at)) < new Date() ||
    !["ringing", "active"].includes(String(call.state))
  )
    return { data: [], state: "ended" };
  const data = await rawChatRows(
    getDatabase().select({ sequence: sql<string>`${signals.sequence}::text`, kind: signals.kind, payload: signals.payload, senderId: signals.senderId })
      .from(signals).where(and(eq(signals.callId, callId), ne(signals.senderId, userId), gt(signals.sequence, BigInt(after)))).orderBy(asc(signals.sequence)).limit(100),
  );
  return { data, state: call.state };
}
export function rawChatIceConfiguration() {
  try {
    const values: unknown = JSON.parse(chatIceServersJson);
    if (!Array.isArray(values) || values.length > 10) throw new Error();
    for (const entry of values) {
      if (!entry || typeof entry !== "object") throw new Error();
      const urls = Array.isArray(entry.urls) ? entry.urls : [entry.urls];
      if (
        !urls.length ||
        urls.some(
          (url: unknown) =>
            typeof url !== "string" || !/^turns?:|^stuns?:/.test(url),
        )
      )
        throw new Error();
    }
    return { iceServers: values };
  } catch {
    throw createServiceError(503, "invalid_ice_configuration");
  }
}
