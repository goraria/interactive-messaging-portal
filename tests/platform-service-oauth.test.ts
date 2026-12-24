import { beforeEach, expect, it, vi } from "vitest";
import { listOAuthPlatformResources, resolvePlatformOrigin } from "@/services/platform-service";

const fixtures = vi.hoisted(() => ({
  list: vi.fn(),
  getByEndpoint: vi.fn(),
  directory: vi.fn(),
}));

vi.mock("@/models/platform-service", () => ({
  rawListEnabledPlatformServiceIdentifiers: fixtures.list,
  rawGetPlatformServiceByEndpoint: fixtures.getByEndpoint,
}));
vi.mock("@/utils/environment", () => ({
  authUrl: "https://sso.example.test",
  oauthClientId: "chat-test",
  nodeEnv: "production",
}));
vi.mock("@gorth-com/structure/modules/auth/server/sso-directory", () => ({
  createSsoDirectoryClient: () => ({ getSsoDirectory: fixtures.directory }),
}));

const notify = "https://notify.example.test";
const media = "https://media.example.test";

beforeEach(() => {
  vi.resetAllMocks();
  fixtures.directory.mockResolvedValue({
    environment: "production",
    services: {
      notify: { origin: notify, audience: notify, clientBindings: { "chat-test": "chat" } },
      media: { origin: media, audience: media, clientBindings: { "another-client": "social" } },
    },
  });
});

it("signs in with the app audience only when there are no enabled services", async () => {
  fixtures.list.mockResolvedValue([]);
  await expect(listOAuthPlatformResources()).resolves.toEqual([]);
  expect(fixtures.directory).not.toHaveBeenCalled();
});

it("adds only enabled resources linked to the OAuth client and deduplicates them", async () => {
  fixtures.list.mockResolvedValue([
    { identifier: notify },
    { identifier: media },
    { identifier: notify },
    { identifier: "https://unregistered.example.test" },
  ]);
  await expect(listOAuthPlatformResources()).resolves.toEqual([notify]);
});

it("uses the notification alias and respects a disabled configured endpoint", async () => {
  fixtures.getByEndpoint
    .mockResolvedValueOnce(undefined)
    .mockResolvedValueOnce({ enabled: true, resourceIdentifier: notify });
  await expect(resolvePlatformOrigin("notification")).resolves.toBe(notify);
  expect(fixtures.getByEndpoint).toHaveBeenLastCalledWith("notify");

  fixtures.directory.mockClear();
  fixtures.getByEndpoint.mockResolvedValueOnce({ enabled: false, resourceIdentifier: notify });
  await expect(resolvePlatformOrigin("notification")).resolves.toBeUndefined();
  expect(fixtures.directory).not.toHaveBeenCalled();
});

it("excludes worker-only services and other namespaces from the interactive grant", async () => {
  const services = Object.fromEntries(["media", "resource", "discovery", "commerce", "insight"].map((key) => {
    const origin = "https://" + key + ".example.test";
    return [key, { origin, audience: origin, clientBindings: { "chat-test": key === "resource" ? "other" : "chat" } }];
  }));
  fixtures.list.mockResolvedValue(Object.values(services).map(({ origin }) => ({ identifier: origin })));
  fixtures.directory.mockResolvedValue({ services, environment: "production" });
  await expect(listOAuthPlatformResources()).resolves.toEqual([
    "https://media.example.test",
  ]);
});

it("keeps sign-in app-only on a platform DB or directory outage", async () => {
  fixtures.list.mockRejectedValueOnce(new Error("unavailable"));
  await expect(listOAuthPlatformResources()).resolves.toEqual([]);
  fixtures.list.mockResolvedValue([{ identifier: "https://media.example.test" }]);
  fixtures.directory.mockRejectedValue(new Error("unavailable"));
  await expect(listOAuthPlatformResources()).resolves.toEqual([]);
});
