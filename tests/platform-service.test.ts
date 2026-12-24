import { Hono } from "hono";
import type { MiddlewareHandler } from "hono";
import { beforeEach, expect, it, vi } from "vitest";
import type { Binding } from "@/modules/utils/interface";
import { oauthClientId } from "@/utils/environment";

const fixture = vi.hoisted(() => ({
  create: vi.fn(),
  reorder: vi.fn(),
  find: vi.fn(),
  directory: vi.fn(),
  forward: vi.fn(),
  caller: vi.fn(),
}));

vi.mock("@/models/platform-service", () => ({
  rawCreatePlatformServiceManagement: fixture.create,
  rawDeletePlatformServiceManagement: vi.fn(),
  rawGetPlatformServiceByEndpoint: fixture.find,
  rawGetPlatformServiceManagement: vi.fn(),
  rawListPlatformServicesManagement: vi.fn(() => []),
  rawReorderPlatformServicesManagement: fixture.reorder,
  rawUpdatePlatformServiceManagement: vi.fn(),
}));

vi.mock("@gorth-com/structure/modules/auth/server/sso-directory", () => ({
  createSsoDirectoryClient: () => ({ getSsoDirectory: fixture.directory }),
}));

vi.mock("@/middlewares/auth", () => ({
  requireAuth: (): MiddlewareHandler<Binding> => async (context, next) => {
    const role = context.req.header("x-test-role");
    if (role) {
      context.set("auth", {
        verifiedBy: "better-auth",
        localRole: role,
      } as Binding["Variables"]["auth"]);
    }
    await next();
  },
}));

vi.mock("@/services/route-forwarding", () => ({ rawForwardRouteRequest: fixture.forward }));
vi.mock("@gorth-com/structure/utils/requester", () => ({ requester: fixture.caller }));

import { actForwardPlatform } from "@/controllers/platform";
import { actCheckServiceHealth } from "@/controllers/service-health";
import type { SessionEnv } from "@/middlewares/session";
import { platformServiceRoutes } from "@/routes/platform-service";

const app = new Hono<Binding>().route("/platform-service", platformServiceRoutes);
const health = new Hono().get("/external/:endpoint/health", actCheckServiceHealth);
const proxy = new Hono<SessionEnv>();
proxy.get("/external/:endpoint/*", async (context, next) => {
  context.set("credentials", {
    credentials: { accessToken: "fixture-token", audiences: context.req.query("old") ? [] : [identifier] },
  } as SessionEnv["Variables"]["credentials"]);
  await next();
}, actForwardPlatform);

const identifier = "https://notify.example.test";
const firstId = "cb34110b-38a9-49d1-bb27-17d5aa25a18d";
const secondId = "b1baad96-d052-4636-a7ef-2ced99953f3d";

beforeEach(() => {
  vi.resetAllMocks();
  fixture.directory.mockResolvedValue({
    environment: "production",
    services: { notify: { origin: identifier, audience: identifier } },
  });
  fixture.create.mockResolvedValue({ id: firstId });
});

function adminRequest(body: unknown, path = "", method = "POST", role = "admin") {
  return app.request(`/platform-service${path}`, {
    method,
    headers: { "Content-Type": "application/json", "x-test-role": role },
    body: JSON.stringify(body),
  });
}

it("creates a free-form endpoint for a registered SSO resource and rejects arbitrary upstreams", async () => {
  const input = { endpoint: "alerts", name: "Alerts", resourceIdentifier: identifier, enabled: true };
  expect((await adminRequest(input)).status).toBe(201);
  expect((await adminRequest({ ...input, resourceIdentifier: "https://unknown.example.test" })).status).toBe(400);
  expect((await adminRequest({ ...input, endpoint: "payment" })).status).toBe(400);
  expect(fixture.create).toHaveBeenCalledExactlyOnceWith(input);
});

it("restricts reordering to admins and rejects stale or malformed orders", async () => {
  const order = { before: [firstId, secondId], after: [secondId, firstId] };
  expect((await adminRequest(order, "/order", "PATCH", "user")).status).toBe(403);
  expect((await adminRequest({ ...order, after: [secondId, secondId] }, "/order", "PATCH")).status).toBe(400);
  fixture.reorder.mockResolvedValueOnce(false).mockResolvedValueOnce(true);
  expect((await adminRequest(order, "/order", "PATCH")).status).toBe(409);
  expect((await adminRequest(order, "/order", "PATCH", "master")).status).toBe(200);
  expect(fixture.reorder).toHaveBeenCalledTimes(2);
});

it("requests new authorization only for an eligible audience missing from the grant", async () => {
  fixture.find.mockResolvedValue({ resourceIdentifier: identifier, enabled: true, deletedAt: null });
  const request = () => proxy.request("/external/alerts/count?old=1");
  expect(await (await request()).json()).toEqual({ error: "service_access_unavailable" });
  fixture.directory.mockResolvedValue({
    environment: "production",
    services: { notify: { origin: identifier, audience: identifier, clientBindings: { [oauthClientId]: "chat" } } },
  });
  const response = await request();
  expect(response.status).toBe(403);
  expect(await response.json()).toEqual({ error: "reauthorization_required" });
  expect(fixture.forward).not.toHaveBeenCalled();
});

it("forwards a custom endpoint over the existing service path and stops serving disabled aliases", async () => {
  fixture.find.mockResolvedValue({ resourceIdentifier: identifier, enabled: true, deletedAt: null });
  fixture.forward.mockResolvedValue(new Response("{}", { status: 200 }));
  const request = () => proxy.request("/external/alerts/count");
  expect((await request()).status).toBe(200);
  expect(fixture.forward.mock.calls[0]?.[0]?.url.href).toBe(`${identifier}/notification/count`);
  expect(fixture.forward.mock.calls[0]?.[0]?.headers.get("authorization")).toBe("Bearer fixture-token");
  fixture.find.mockResolvedValue({ resourceIdentifier: identifier, enabled: false, deletedAt: null });
  expect((await request()).status).toBe(404);
  expect(fixture.forward).toHaveBeenCalledTimes(1);
});

it("does not fall back to the environment for an explicitly disabled health endpoint", async () => {
  fixture.find.mockResolvedValue({ resourceIdentifier: identifier, enabled: false, deletedAt: null });
  expect((await health.request("/external/notification/health")).status).toBe(404);
  expect((await health.request("/external/notify/health")).status).toBe(404);
  expect(fixture.directory).not.toHaveBeenCalled();
});

it.each([
  { status: 200, body: { status: "ok" }, responseStatus: 200 },
  { status: 503, body: { error: "unavailable" }, responseStatus: 503 },
  { status: 502, body: "Bad gateway", responseStatus: 502 },
  { status: 204, body: null, responseStatus: 200 },
  { status: 205, body: null, responseStatus: 200 },
  { status: 304, body: null, responseStatus: 200 },
])("returns health status $status and its source in JSON", async ({ status, body, responseStatus }) => {
  fixture.find.mockResolvedValue({ resourceIdentifier: identifier, enabled: true, deletedAt: null });
  fixture.caller.mockResolvedValue({ status, data: body });

  const response = await health.request("/external/alerts/health");
  expect(response.status).toBe(responseStatus);
  expect(await response.json()).toEqual({ source: "app", status, body });
  expect(response.headers.get("Cache-Control")).toBe("no-store");
  expect(fixture.caller).toHaveBeenCalledWith(expect.objectContaining({
    url: new URL("/health", identifier),
    redirect: "manual",
    maxResponseBytes: 64 * 1024,
  }));
});
