import { beforeAll, beforeEach, expect, it, vi } from "vitest";
import {
  generateKeyPair,
  exportJWK,
  SignJWT,
} from "@gorth-com/structure/cores/jose";
vi.mock("@/utils/environment", () => ({
  appUrl: "https://chat-machine.test",
  authUrl: "https://sso-machine.test",
  isProduction: true,
}));
import { rawVerifyChatBackend } from "@/services/chat-platform";
let pair: Awaited<ReturnType<typeof generateKeyPair>>,
  key: Awaited<ReturnType<typeof exportJWK>>;
beforeAll(async () => {
  pair = await generateKeyPair("ES256");
  key = {
    ...(await exportJWK(pair.publicKey)),
    kid: "chat-machine-key",
    alg: "ES256",
  };
});
beforeEach(() => {
  vi.spyOn(globalThis, "fetch").mockImplementation(async (input) => {
    const url = input instanceof Request ? input.url : String(input);
    if (url !== "https://sso-machine.test/auth/jwks")
      throw new Error("Unexpected network");
    return Response.json({ keys: [key] });
  });
});
async function token(override: Record<string, unknown> = {}, typ = "at+jwt") {
  const now = Math.floor(Date.now() / 1000);
  return new SignJWT({
    iss: "https://sso-machine.test/auth",
    aud: "https://chat-machine.test",
    sub: "existing-confidential",
    azp: "existing-confidential",
    client_id: "existing-confidential",
    iat: now,
    exp: now + 120,
    scope: "chat:dispatch",
    ...override,
  })
    .setProtectedHeader({ alg: "ES256", kid: "chat-machine-key", typ })
    .sign(pair.privateKey);
}
function request(
  bearer?: string,
  headers: Record<string, string | undefined> = {},
) {
  const wire = new Headers();
  for (const [name, value] of Object.entries(headers))
    if (value !== undefined) wire.set(name, value);
  if (bearer) wire.set("Authorization", "Bearer " + bearer);
  return new Request("https://chat-machine.test/event/dispatch", {
    headers: wire,
  });
}
it("verifies a real signed machine JWT through the native Better Auth verifier", async () => {
  await expect(
    rawVerifyChatBackend(request(await token())),
  ).resolves.toBeUndefined();
});
it.each([
  { scope: "chat:read" },
  { sub: "user", sid: "session" },
  // Better Auth normalizes client_id from azp after signature verification.
  { azp: "different" },
  { azp: undefined },
  { client_id: undefined },
  { iss: "https://foreign.test/auth" },
  { aud: "https://foreign.test" },
  { exp: 1 },
  { iat: 9999999999, exp: 99999999999 },
  { cnf: { jkt: "bound-proof" } },
  { status: "inactive" },
])("rejects invalid or user grants %j", async (override) => {
  await expect(
    rawVerifyChatBackend(request(await token(override))),
  ).rejects.toBeTruthy();
});
it("rejects missing, ID, overlong and tampered tokens", async () => {
  await expect(rawVerifyChatBackend(request())).rejects.toBeTruthy();
  await expect(
    rawVerifyChatBackend(request(await token({}, "JWT"))),
  ).rejects.toBeTruthy();
  const now = Math.floor(Date.now() / 1000);
  await expect(
    rawVerifyChatBackend(request(await token({ exp: now + 3600 }))),
  ).rejects.toBeTruthy();
  const parts = (await token()).split(".");
  parts[2] = "A".repeat(parts[2]!.length);
  await expect(
    rawVerifyChatBackend(request(parts.join("."))),
  ).rejects.toBeTruthy();
});
it.each([
  { Cookie: "session=normal" },
  { Origin: "https://chat-machine.test" },
  { "Sec-Fetch-Site": "same-origin" },
])("rejects browser headers even with valid tokens %j", async (headers) => {
  await expect(
    rawVerifyChatBackend(request(await token(), headers)),
  ).rejects.toMatchObject({ statusCode: 403 });
});
it("requires the storage URL audience and a 120-second lifetime", async () => {
  const storage = {
    aud: "https://chat-machine.test/internal/storage/credential",
    scope: "storage:chat:credential",
  };
  await expect(
    rawVerifyChatBackend(request(await token(storage)), true),
  ).resolves.toBeUndefined();
  await expect(
    rawVerifyChatBackend(request(await token()), true),
  ).rejects.toBeTruthy();
  await expect(
    rawVerifyChatBackend(
      request(
        await token({ ...storage, exp: Math.floor(Date.now() / 1000) + 300 }),
      ),
      true,
    ),
  ).rejects.toBeTruthy();
});

vi.mock("@/services/platform-service", () => ({
  resolvePlatformOrigin: async (endpoint: string) => ({
    notification: "https://notify-machine.test",
    resource: "https://resource-machine.test",
    discovery: "https://discovery-machine.test",
    media: "https://media-machine.test",
    insight: "https://insight-machine.test",
  } as Record<string, string>)[endpoint],
}));
