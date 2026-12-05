import "server-only";
import { callResponse } from "@gorth-com/structure/modules/http";
import type { IdentityCacheInput } from "@gorth-com/structure/modules/auth/server";
import { createSsoUserInfoCache } from "@gorth-com/structure/modules/auth/server/sso-userinfo";
import { authUrl } from "@/utils/environment";
import { ssoUserInfoSchema } from "@/schemas/sso";
import type { SsoAccessTokenClaims } from "@/services/sso";

const profiles = createSsoUserInfoCache<SsoAccessTokenClaims>({
  authUrl,
  async loadProfile(url, accessToken) {
    const response = await callResponse({
      url,
      method: "GET",
      headers: { Authorization: "Bearer " + accessToken, Accept: "application/json" },
      redirect: "error",
      cache: "no-store",
      timeout: 10_000,
    });
    return { status: response.status, data: response.ok ? await response.json() : null };
  },
  parse: (value) => ssoUserInfoSchema.parse(value),
  allowed: (profile) => !profile.status || profile.status === "active",
});

export async function rawGetSsoUserInfo(
  accessToken: string,
  options: IdentityCacheInput = {},
): Promise<SsoAccessTokenClaims> {
  return await profiles.get(accessToken, options);
}

export async function rawForgetSsoUserInfo(accessToken: string) {
  await profiles.forget(accessToken);
}
