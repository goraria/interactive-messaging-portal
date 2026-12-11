import { beforeEach, expect, it, vi } from "vitest";
const state = vi.hoisted(() => ({ request: vi.fn() }));
vi.mock("@/utils/environment", () => ({
  appUrl: "https://chat.test",
  authUrl: "https://sso.test",
  oauthClientId: "existing-chat-confidential",
  oauthClientSecret: "fixture-only-client-secret",
  isProduction: true,
}));
vi.mock("@gorth-com/structure/utils/requester", () => ({ requester: state.request }));
beforeEach(() => {
  vi.resetModules();
  state.request.mockReset();
});
it("uses native client-credentials requests and reuses the same confidential identity per service", async () => {
  state.request.mockResolvedValue({
    status: 200,
    data: {
      access_token: "fixture-token",
      token_type: "Bearer",
      expires_in: 300,
    },
  });
  const { rawChatBackendToken: chatBackendToken } = await import("@/services/chat-platform");
  const [a, b] = await Promise.all([
    chatBackendToken("notification"),
    chatBackendToken("notification"),
  ]);
  expect(a).toBe(b);
  expect(state.request).toHaveBeenCalledTimes(1);
  const request = state.request.mock.calls[0]![0];
  const body = new URLSearchParams(String(request.body));
  expect(body.get("grant_type")).toBe("client_credentials");
  expect(body.has("client_id")).toBe(false);
  expect(body.has("client_secret")).toBe(false);
  expect(new Headers(request.headers).get("authorization")).toBe(
    "Basic " +
      Buffer.from(
        "existing-chat-confidential:fixture-only-client-secret",
      ).toString("base64"),
  );
  expect(body.get("resource")).toBe("https://notify.test");
  expect(body.get("scope")).toBe("chat:notification:publish");
  expect(request.redirect).toBe("error");
});
it("keeps the dispatcher logical audience distinct from the HTTP app URL", async () => {
  state.request.mockResolvedValue({
    status: 200,
    data: {
      access_token: "fixture-token",
      token_type: "Bearer",
      expires_in: 300,
    },
  });
  const { rawChatBackendToken: chatBackendToken } = await import("@/services/chat-platform");
  await chatBackendToken("chat");
  expect(
    new URLSearchParams(String(state.request.mock.calls[0]![0].body)).get(
      "resource",
    ),
  ).toBe("https://chat.test");
});
it("does not attach backend identity to delegated user calls and prevents URL escape", async () => {
  state.request.mockResolvedValue({ status: 200, data: { id: "result" } });
  const { rawChatPlatformRequest: chatPlatformRequest } = await import("@/services/chat-platform");
  await chatPlatformRequest(
    "media",
    "/media/upload",
    "POST",
    {},
    "user-access-token",
  );
  expect(state.request.mock.calls[0]![0].headers.Authorization).toBe(
    "Bearer user-access-token",
  );
  await expect(
    chatPlatformRequest("media", "//attacker.test/path", "GET"),
  ).rejects.toMatchObject({ statusCode: 400 });
  await expect(
    chatPlatformRequest("media", "/media/../../auth/token", "GET"),
  ).rejects.toMatchObject({ statusCode: 400 });
});
it("fails closed for bad grant response and rejects browser calls to machine routes", async () => {
  state.request.mockResolvedValue({
    status: 200,
    data: { access_token: "x", token_type: "Bearer", expires_in: 3600 },
  });
  const { rawChatBackendToken: chatBackendToken, rawVerifyChatBackend: verifyChatBackend } =
    await import("@/services/chat-platform");
  await expect(chatBackendToken("media")).rejects.toMatchObject({
    statusCode: 503,
  });
  await expect(
    verifyChatBackend(
      new Request("https://chat.test/event/dispatch", {
        headers: { Cookie: "session=not-a-machine-grant" },
      }),
    ),
  ).rejects.toMatchObject({ statusCode: 403 });
});

it("distinguishes token endpoint failures from service responses", async () => {
  const { rawChatBackendToken, rawChatPlatformRequest } =
    await import("@/services/chat-platform");
  state.request.mockResolvedValueOnce({
    status: 401,
    data: { error: "invalid_client", error_description: "fixture secret" },
  });
  await expect(rawChatBackendToken("notification")).rejects.toMatchObject({
    statusCode: 503,
    code: "backend_grant_rejected",
    upstreamStatus: 401,
    upstreamCode: "invalid_client",
  });
  state.request
    .mockResolvedValueOnce({
      status: 200,
      data: { access_token: "fixture-token", token_type: "Bearer", expires_in: 300 },
    })
    .mockResolvedValueOnce({ status: 502, data: { error: "private_upstream_detail" } });
  await expect(
    rawChatPlatformRequest("notification", "/notification/event", "POST", {}),
  ).rejects.toMatchObject({
    statusCode: 503,
    code: "platform_request_failed",
    upstreamStatus: 502,
    upstreamCode: undefined,
  });
});

it("keeps Retry-After from a throttled Insight request", async () => {
  const { rawChatPlatformRequest } = await import("@/services/chat-platform");
  state.request
    .mockResolvedValueOnce({
      status: 200,
      data: { access_token: "fixture-token", token_type: "Bearer", expires_in: 300 },
    })
    .mockResolvedValueOnce({ status: 429, data: {}, headers: new Headers({ "retry-after": "90" }) });
  await expect(
    rawChatPlatformRequest("insight", "/insight/chat/event", "POST", {}),
  ).rejects.toMatchObject({ upstreamStatus: 429, retryAfterSeconds: 90 });
});

vi.mock("@/services/platform-service", () => ({
  resolvePlatformOrigin: async (endpoint: string) => ({
    notification: "https://notify.test",
    resource: "https://resource.test",
    discovery: "https://discovery.test",
    media: "https://media.test",
    insight: "https://insight.test",
  } as Record<string, string>)[endpoint],
}));
