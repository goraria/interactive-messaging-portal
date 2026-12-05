import { Hono } from "hono";
import { beforeEach, expect, it, vi } from "vitest";
import type { MiddlewareHandler } from "hono";
import type { Binding } from "@/modules/utils/interface";

const fixtures = vi.hoisted(() => ({
  list: vi.fn(() => []),
  create: vi.fn(),
}));

vi.mock("@/models/external-origin", () => ({
  rawListExternalOriginsManagement: fixtures.list,
  rawCreateExternalOriginManagement: fixtures.create,
  rawGetExternalOriginManagement: vi.fn(),
  rawUpdateExternalOriginManagement: vi.fn(),
}));

vi.mock("@/middlewares/auth", () => ({
  requireAuth: (): MiddlewareHandler<Binding> => async (context, next) => {
    const role = context.req.header("x-test-local-role");
    if (role) context.set("auth", {
      localRole: role,
      verifiedBy: context.req.header("authorization") ? "single-sign-on" : "better-auth",
    } as Binding["Variables"]["auth"]);
    await next();
  },
}));

import { externalOriginRoutes } from "@/routes/external-origin";
const app = new Hono<Binding>().route("/external-origin", externalOriginRoutes);

beforeEach(() => {
  vi.clearAllMocks();
  fixtures.create.mockResolvedValue({ id: "new-origin" });
});

it.each([
  ["", 401],
  ["user", 403],
  ["vice", 403],
  ["admin", 200],
  ["master", 200],
])("checks the local role %s on reads", async (role, status) => {
  const response = await app.request("/external-origin", {
    headers: { "x-test-local-role": role, "x-test-sso-role": "admin" },
  });
  expect(response.status).toBe(status);
  expect(fixtures.list).toHaveBeenCalledTimes(status === 200 ? 1 : 0);
});

it("requires a local administrator to create an origin", async () => {
  for (const role of ["user", "admin"]) {
    const response = await app.request("/external-origin", {
      method: "POST",
      headers: { "Content-Type": "application/json", "x-test-local-role": role },
      body: JSON.stringify({ url: "https://media.example.org/", enabled: true }),
    });
    expect(response.status).toBe(role === "admin" ? 201 : 403);
  }
  expect(fixtures.create).toHaveBeenCalledExactlyOnceWith({
    url: "https://media.example.org",
    enabled: true,
  });
});

it("rejects an SSO bearer token on the app administration API", async () => {
  const response = await app.request("/external-origin", {
    headers: {
      Authorization: "Bearer test-only",
      "x-test-local-role": "master",
    },
  });
  expect(response.status).toBe(401);
  expect(fixtures.list).not.toHaveBeenCalled();
});

it("rejects a URL with a path before writing an origin", async () => {
  const response = await app.request("/external-origin", {
    method: "POST",
    headers: { "Content-Type": "application/json", "x-test-local-role": "master" },
    body: JSON.stringify({ url: "https://media.example.org/video.m3u8", enabled: true }),
  });
  expect(response.status).toBe(400);
  expect(fixtures.create).not.toHaveBeenCalled();
});
