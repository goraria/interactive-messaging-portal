# Fullstack environment URLs

Use `.env.example` as the active root contract. Files under `pkg` are archived
and do not configure the fullstack application.

- `NEXT_PUBLIC_APP_URL`: Chat origin, locally `http://localhost:3030`.
- `NEXT_PUBLIC_AUTH_URL`: fullstack SSO origin, locally `http://localhost:3000`.
  All OAuth endpoints use this origin; no separate port 8080 backend is needed.
- `NEXT_OAUTH_CLIENT_ID`: registered Chat OAuth client identifier.
- The Chat origin configured by `NEXT_PUBLIC_APP_URL` is also its OAuth resource identifier.
- Configure service audiences in `/admin/service` using the registered SSO resources.

Remove obsolete SSO client/server URL variables and duplicate platform
server URL variables from private env and deployment configuration.
There are no compatibility fallbacks.
Browser API calls remain same-origin relative paths, not port 5050.

Restart development after changing environment values. Set public variables
before production builds because Next.js includes them at build time.
Sign in again after changing a service resource to obtain a grant for the new audience.
