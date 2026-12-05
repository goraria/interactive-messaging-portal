"use client";

import { useMemo } from "react";
import Link from "next/link";
import { useParams } from "next/navigation";
import { Button } from "@gorth-com/primitive/custom/button";
import {
  MessageCircleOff,
  TriangleAlert,
} from "@gorth-com/primitive/cores/lucide";
import { cn } from "@gorth-com/primitive/cores/cn";
import { useLayout } from "@gorth-com/primitive/providers/layout";
import { Broadcast } from "@/components/form/broadcast";
import { ConversationState } from "@/components/conversation/conversation-state";
import { MessHeader } from "@/components/conversation/mess-header";
import { useAuth } from "@/hooks/use-auth";
import { useUser } from "@/hooks/use-user";
import { visitor } from "@/utils/constant";
import { getConversationPeer } from "@/utils/conversation";
import { readRouteId } from "@/utils/client/formatter";
import { useConversationQuery } from "@/queries/chat";
import { useNetworkErrorToast } from "@/hooks/use-network-error-toast";

export default function ChatConversationPage() {
  const { variant, width } = useLayout();
  const params = useParams<{ id?: string | string[] }>();
  const id = readRouteId(params.id);
  const auth = useAuth();
  const { user, loading: userLoading } = useUser();
  const conversationQuery = useConversationQuery(
    id,
    auth.authenticated && Boolean(user),
  );
  const conversation = conversationQuery.data ?? null;
  const networkError = useNetworkErrorToast(conversationQuery.error);
  const peer = useMemo(
    () => (conversation ? getConversationPeer(conversation, user) : null),
    [conversation, user],
  );

  if (auth.loading || userLoading || (user && conversationQuery.isPending)) {
    return (
      <div className={cn("flex min-h-0 flex-1", variant === "floating" && "pb-2")}>
        <ConversationState loading className="min-h-0" />
      </div>
    );
  }

  if (conversationQuery.error) {
    return (
      <ConversationState
        icon={TriangleAlert}
        title="Unable to load conversation"
        description={networkError ? undefined : conversationQuery.error.message}
        className="h-full"
      />
    );
  }

  if (!conversation) {
    return (
      <main className="flex h-full flex-col items-center justify-center gap-4 p-6">
        <ConversationState
          icon={MessageCircleOff}
          title="Conversation not found"
          description="This message thread is unavailable."
          className="min-h-0"
        />
        <Button render={<Link href="/chat" />} nativeButton={false}>
          Back to inbox
        </Button>
      </main>
    );
  }

  const conversationName =
    conversation.type === "direct"
      ? (peer?.name ?? conversation.title ?? "Direct message")
      : (conversation.title ?? conversation.slug ?? "Conversation");
  const subtitle =
    conversation.type === "direct"
      ? (peer?.email ?? "Direct message")
      : `${conversation.members.length} members`;
  const avatar = conversation.type === "direct" ? peer?.image : null;
  const userAvatars = Object.fromEntries(
    conversation.members.map((member) => [member.externalUserId, member.image]),
  );

  return (
    <div
      className={cn(
        "flex min-h-0 flex-1 flex-col",
        variant === "floating" && "w-full gap-2 pb-2",
        variant === "floating" &&
          (width === "narrow" ? "container mx-auto px-6" : "px-2"),
        variant === "inset" && "overflow-hidden",
      )}
    >
      <MessHeader
        conversationName={conversationName}
        avatar={avatar}
        subtitle={subtitle}
        conversationId={conversation.id}
        userId={user?.id}
        callsEnabled={
          conversation.type === "direct" && !conversation.archivedAt
        }
      />
      <Broadcast
        key={conversation.id}
        conversationId={conversation.id}
        username={user?.name ?? visitor.name}
        userId={user?.externalUserId ?? auth.account?.id}
        userAvatars={userAvatars}
        canSend={Boolean(user) && !conversation.archivedAt}
      />
    </div>
  );
}
