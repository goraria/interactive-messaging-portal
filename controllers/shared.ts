import type { Event } from "@/modules/utils/interface";
import { getParam } from "@/utils/controller";
import { rawGetOAuthProtectedResourceMetadata } from "@/services/sso";

export function actHello(context: Event) {
  return context.json({ message: "Hello Next.js!" });
}

export function actHealth(context: Event) {
  return context.json({ status: "ok", timestamp: new Date().toISOString() });
}
export function actQuery(context: Event) {
  return context.json({ query: context.req.query("query") });
}
export function actParam(context: Event) {
  return context.json({ param: getParam(context, "param") });
}
export function actProtectedResourceMetadata(context: Event) {
  return context.json(rawGetOAuthProtectedResourceMetadata());
}
