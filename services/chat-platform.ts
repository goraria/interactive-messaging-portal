import "server-only"
import { resolvePlatformOrigin } from "@/services/platform-service"
import {
  clientCredentialsTokenRequest,
  requestToResourceInput,
  verifyAccessTokenRequest,
  isInsufficientScopeError,
} from "better-auth/oauth2"
import { chatGrantSchema } from "@/schemas/chat-platform"
import { requester } from "@gorth-com/structure/utils/requester"
import * as environment from "@/utils/environment"
import { createServiceError } from "@/utils/service"

const registry = {
  notification: "notification",
  resource: "resource",
  discovery: "discovery",
  media: "media",
  insight: "insight",
} as const
const machineScopes = {
  notification: "chat:notification:publish",
  discovery: "chat:discovery:write",
  media: "chat:media:delegate",
  insight: "chat:insight:publish",
  chat: "chat:dispatch",
}
const grants = new Map<string, { token: string; expires: number }>()
const inflight = new Map<string, Promise<string>>()

const diagnosticCodes = new Set([
  "invalid_access_token", "insufficient_scope", "unauthorized_oauth_client",
  "invalid_client", "unauthorized_client", "invalid_scope", "invalid_target",
  "rate_limit_unavailable", "rate_limit_exceeded", "service_not_configured",
  "sso_directory_unavailable", "sso_service_bindings_unavailable", "sso_service_not_registered",
  "machine_oauth_not_configured", "invalid_sync_event",
  "recipient_not_registered", "invalid_request", "internal_error",
  "auth_unavailable", "internal_server_error",
])

function platformFailure(status: number, data: unknown, retryAfter?: unknown) {
  const code = data && typeof data === "object" && "error" in data ? data.error : undefined
  let retryAfterSeconds: number | undefined
  if (status === 429) {
    const header = typeof retryAfter === "string" ? retryAfter.trim() : ""
    const delay = /^\d+$/.test(header)
      ? Number(header)
      : Math.ceil((Date.parse(header) - Date.now()) / 1000)
    retryAfterSeconds = Number.isSafeInteger(delay) && delay > 0 ? delay : 60
  }
  return {
    status,
    code: typeof code === "string" && diagnosticCodes.has(code) ? code : undefined,
    retryAfterSeconds,
  }
}

export function rawTrustedChatOrigin(raw: string) {
  let url: URL
  try {
    url = new URL(raw)
  } catch {
    throw createServiceError(503, "platform_not_configured")
  }
  if (
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    url.pathname !== "/" ||
    (url.protocol !== "https:" &&
      (environment.isProduction ||
        url.protocol !== "http:" ||
        !["localhost", "127.0.0.1", "[::1]"].includes(url.hostname)))
  )
    throw createServiceError(503, "invalid_platform_origin")
  return url.origin
}
export async function rawChatBackendToken(domain: keyof typeof machineScopes, serviceOrigin?: string) {
  const resource = rawTrustedChatOrigin(domain === "chat" ? environment.appUrl : serviceOrigin ?? await resolvePlatformOrigin(registry[domain]) ?? "")
  const key = domain + ":" + resource
  const existing = grants.get(key)
  if (existing && existing.expires > Date.now() + 30000) return existing.token
  if (inflight.has(key)) return inflight.get(key)!
  const request = (async () => {
    try {
      if (
        !environment.oauthClientId ||
        !environment.oauthClientSecret
      )
        throw new Error()
      const endpoint = new URL(
        "/auth/oauth2/token",
        rawTrustedChatOrigin(environment.authUrl)
      ).href
      const input = await clientCredentialsTokenRequest({
        options: {
          clientId: environment.oauthClientId,
          clientSecret: environment.oauthClientSecret,
        },
        tokenEndpoint: endpoint,
        tokenEndpointAuth: {
          method: "client_secret_basic",
        },
        scope: machineScopes[domain],
        resource,
      })
      const result = await requester({
        url: endpoint,
        method: "POST",
        headers: input.headers,
        body: input.body,
        redirect: "error",
        cache: "no-store",
        timeout: 10000,
        acceptStatus: () => true,
      }).catch(() => {
        throw createServiceError(503, "backend_grant_transport_failed")
      })
      if (result.status < 200 || result.status >= 300)
        throw createServiceError(503, "backend_grant_rejected", platformFailure(result.status, result.data))
      const grant = chatGrantSchema.parse(result.data)
      grants.set(key, {
        token: grant.access_token,
        expires: Date.now() + grant.expires_in * 1000,
      })
      return grant.access_token
    } catch (error) {
      if (error instanceof Error && "statusCode" in error) throw error
      throw createServiceError(503, "backend_grant_unavailable")
    }
  })()
  inflight.set(key, request)
  try {
    return await request
  } finally {
    inflight.delete(key)
  }
}
export async function rawChatPlatformRequest<T>(
  domain: keyof typeof registry,
  path: string,
  method: "GET" | "POST" | "DELETE",
  body?: unknown,
  userToken?: string
): Promise<T> {
  const origin = rawTrustedChatOrigin(await resolvePlatformOrigin(registry[domain]) ?? "")
  const target = new URL(origin)
  if (
    !path.startsWith("/" + domain + "/") ||
    path.includes("?") ||
    path.includes("#")
  )
    throw createServiceError(400, "invalid_platform_path")
  target.pathname = path
  if (!target.pathname.startsWith("/" + domain + "/"))
    throw createServiceError(400, "invalid_platform_path")
  let token = userToken
  if (!token) {
    if (domain === "resource")
      throw createServiceError(403, "delegated_user_token_required")
    token = await rawChatBackendToken(domain, origin)
  }
  const result = await requester<T>({
    url: target,
    method,
    body,
    headers: {
      Authorization: `Bearer ${token}`,
      Accept: "application/json",
      "Content-Type": "application/json",
    },
    redirect: "error",
    cache: "no-store",
    timeout: 10000,
    acceptStatus: () => true,
  }).catch(() => {
    throw createServiceError(503, "platform_transport_failed")
  })
  if (result.status === 401 && !userToken) grants.delete(domain + ":" + origin)
  if (result.status < 200 || result.status >= 300)
    throw createServiceError(
      result.status >= 500 ? 503 : result.status,
      "platform_request_failed",
      platformFailure(result.status, result.data, result.headers?.get("retry-after") ?? undefined)
    )
  return result.data
}
export async function rawVerifyChatBackend(request: Request, storage = false) {
  if (
    ["cookie", "origin", "sec-fetch-site"].some((name) =>
      request.headers.has(name)
    )
  )
    throw createServiceError(403, "machine_request_required")
  const auth = rawTrustedChatOrigin(environment.authUrl)
  const scope = storage ? "storage:chat:credential" : "chat:dispatch"
  const maxAge = storage ? 120 : 600
  const audience = storage
    ? new URL(
        "/internal/storage/credential",
        rawTrustedChatOrigin(environment.appUrl)
      ).href
    : rawTrustedChatOrigin(environment.appUrl)
  const input = requestToResourceInput(request)
  if (
    !input.authorizationHeader ||
    !/^Bearer [^\s]+$/i.test(input.authorizationHeader)
  )
    throw createServiceError(401, "missing_machine_grant")
  input.authorizationHeader = "Bearer " + input.authorizationHeader.slice(7)
  try {
    const claims = await verifyAccessTokenRequest(input, {
      jwksUrl: new URL("/auth/jwks", auth).href,
      requiredScopes: [scope],
      verifyOptions: {
        issuer: new URL("/auth", auth).href,
        audience,
        typ: "at+jwt",
        algorithms: ["RS256", "ES256", "EdDSA"],
        requiredClaims: ["iss", "aud", "sub", "client_id", "iat", "exp"],
        maxTokenAge: maxAge,
      },
    })
    if (
      typeof claims.client_id !== "string" ||
      !claims.client_id ||
      claims.sub !== claims.client_id ||
      claims.sid !== undefined ||
      typeof claims.iat !== "number" ||
      typeof claims.exp !== "number" ||
      claims.exp <= claims.iat ||
      claims.exp - claims.iat > maxAge ||
      (claims.status !== undefined && claims.status !== "active")
    )
      throw createServiceError(403, "forbidden_machine_grant")
  } catch (error) {
    if (error && typeof error === "object" && "statusCode" in error) throw error
    if (isInsufficientScopeError(error))
      throw createServiceError(403, "insufficient_scope")
    const code =
      error && typeof error === "object" && "code" in error
        ? String(error.code)
        : ""
    throw createServiceError(
      /^(ERR_JWT|ERR_JWS|ERR_JOSE|ERR_JWKS_NO_MATCHING_KEY)/.test(code)
        ? 401
        : 503,
      "machine_verification_failed"
    )
  }
}
