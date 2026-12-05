import "server-only"
import { rawMarkRealtimeChatDelivered } from "@/models/chat-delivery"
import { rawReadChatSignalMembership } from "@/models/conversation"
import { createServiceError } from "@/utils/service"
import { conversationSocketPath } from "@/utils/realtime"

export async function rawCreateConversationToken(conversationId: string) {
  // Preserve the existing HTTP endpoint; no OAuth token is returned to JavaScript.
  // The WebSocket handshake independently authenticates the HttpOnly app session.
  return {
    url: conversationSocketPath(conversationId),
    transport: "websocket" as const,
  }
}

export async function rawPublishConversationEvent(eventId: string, lease: string) {
  // Retain durable delivery accounting/retry. Sockets can already observe the
  // committed chat_event without waiting for this background acknowledgement.
  const [published] = await rawMarkRealtimeChatDelivered(eventId, lease)
  if (!published) throw createServiceError(409, "realtime_delivery_lease_lost")
}

export async function rawReadConversationSignal(
  conversationId: string,
  userId: string
) {
  const [row] = await rawReadChatSignalMembership(conversationId, userId)
  if (!row) throw createServiceError(403, "conversation_forbidden")
  return row.sequence
}

