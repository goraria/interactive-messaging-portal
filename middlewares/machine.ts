import type { MiddlewareHandler } from "hono";
import type { Binding } from "@/modules/utils/interface";
import { rawVerifyChatBackend } from "@/services/chat-platform";

export function requireChatMachine(storage = false): MiddlewareHandler<Binding> {
  return async (context, next) => {
    await rawVerifyChatBackend(context.req.raw, storage);
    await next();
  };
}
