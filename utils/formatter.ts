import { formatApiPath as formatApiPathForDomains } from "@gorth-com/structure/utils/formatter";
// Raw execute() results do not use Drizzle's column date decoders.
export function formatChatTimestamp(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (value instanceof Date) return value.toISOString()
  if (typeof value !== "string") throw new TypeError("Invalid Chat timestamp")
  const normalized = /[zZ]$|[+-]\d{2}(?::?\d{2})?$/.test(value)
    ? value
    : value.replace(" ", "T") + "Z"
  return new Date(normalized).toISOString()
}
export function formatChatConversation<T extends Record<string, unknown>>(
  row: T
) {
  return {
    ...row,
    createdAt: formatChatTimestamp(row.createdAt),
    updatedAt: formatChatTimestamp(row.updatedAt),
    archivedAt: formatChatTimestamp(row.archivedAt),
    mutedUntil: formatChatTimestamp(row.mutedUntil),
  }
}

const internalApiDomains = new Set([
  "user",
  "conversation",
  "message",
  "attachment",
  "block",
  "call",
  "event",
  "lab",
  "hello",
  "param",
  "query",
  "health",
])

const externalApiDomains = new Set([
  "billing",
  "discovery",
  "insight",
  "media",
  "notification",
  "payment",
  "resource",
  "commerce",
  "socket",
])

// Canonicalize dynamic same-origin query and mutation paths.
export function formatApiPath(path: string) {
  return formatApiPathForDomains(path, internalApiDomains, externalApiDomains);
}
