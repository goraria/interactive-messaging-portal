import type { Event } from "@/modules/utils/interface";
export function actLabAuth(context: Event) {
  const auth = context.get("auth");
  return context.json(auth);
}
