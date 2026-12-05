import type { Event as HonoEvent, Binding as HonoBinding } from "@gorth-com/principle/utils/interface";
import type { authUserStatuses } from "@gorth-com/structure/utils/formatter";

export interface ExternalOriginInput {
  url: string;
  enabled: boolean;
}

export interface ExternalOrigin extends ExternalOriginInput {
  id: string;
  createdAt: string;
  updatedAt: string;
}

export type Event = HonoEvent<Binding["Variables"]>;

export type AuthUserStatus = (typeof authUserStatuses)[number];

export interface SsoAuthUserClaims extends Record<string, unknown> {
  sub?: string;
  email?: string;
  name?: string | null;
  preferred_username?: string | null;
  status?: AuthUserStatus;
  picture?: string | null;
  user_metadata?: Record<string, unknown>;
  gorth_app?: Record<string, unknown>;
}

export interface SsoAuthUser {
  id: string;
  email: string;
  name: string | null;
  username: string | null;
  image: string | null;
  status: AuthUserStatus;
}

export interface TimestampedUser {
  lastSeenAt?: Date | null;
  syncedAt: Date;
  createdAt: Date;
  updatedAt: Date;
}

export interface AuthPageProps {
  searchParams: Promise<{
    redirect?: string | string[];
  }>;
}

export interface AuthUser {
  id: string;
  email: string;
  name: string;
  username: string | null;
  image: string | null;
}

export type CallerMethod = "GET" | "POST" | "PUT" | "PATCH" | "DELETE";

export type CallerToastConfig =
  | boolean
  | {
      loading?: string;
      success?: string;
      error?: string;
    };

export interface CallerOptions<TData = unknown> {
  url: string;
  method?: CallerMethod;
  data?: TData;
  params?: Record<string, unknown>;
  headers?: Record<string, string>;
  timeout?: number;
  toast?: CallerToastConfig;
  withCredentials?: boolean;
}

export interface CallerExtraOptions {
  auth?: boolean;
  baseURL?: string | null;
  unwrapData?: boolean;
}

export type CallerConfig<TData = unknown> = CallerOptions<TData> &
  CallerExtraOptions;

export type CallerRequestConfig<TData = unknown> = Omit<
  CallerOptions<TData>,
  "method" | "url"
> &
  CallerExtraOptions;

export interface ApiErrorPayload {
  message?: unknown;
  error?: unknown;
  errors?: unknown;
}

export interface EndpointFetchArgs {
  url: string;
  baseUrl?: string | null;
  method?: CallerMethod;
  body?: unknown;
  data?: unknown;
  params?: Record<string, unknown>;
  headers?: HeadersInit;
  timeout?: number;
}

export interface EndpointFetchBaseQueryError {
  status: number | "FETCH_ERROR";
  data?: unknown;
  error?: string;
}

export interface EndpointQueryMeta {
  response?: { status: number };
}

export interface EndpointQueryReturnValue<TResult, TError> {
  data?: TResult;
  error?: TError;
  meta?: EndpointQueryMeta;
}

export interface AuthContextValue {
  account: AuthUser | null;
  loading: boolean;
  signingIn: boolean;
  error: Error | null;
  authenticated: boolean;
  refresh: () => Promise<AuthUser | null>;
  login: (returnTo?: string) => void;
  register: (returnTo?: string) => void;
  logout: (returnTo?: string) => Promise<void>;
}

export interface DemoApiRequest {
  params?: Record<string, string | number | boolean | null | undefined>;
  body?: unknown;
  data?: unknown;
  headers?: Record<string, string>;
  timeout?: number;
}

export interface DemoApiData {
  id: string;
  source: string;
  route: string;
  url: string;
  method: string;
  status: "ok";
  generatedAt: string;
  params: Record<string, string>;
  body: unknown;
  headers: Record<string, string>;
  cookieNames: string[];
  hasAuthorization: boolean;
}

export interface DemoApiError {
  status: number | "FETCH_ERROR";
  error?: string;
  data?: unknown;
}

export interface DemoApiResult {
  data?: DemoApiData;
  error?: DemoApiError;
}

export interface EndpointApiResponseEnvelope<TData = unknown> {
  data?: TData;
  message?: string;
}

export interface AuthMeResponse {
  user?: AuthUser | null;
  gorth_app?: Record<string, unknown>;
  logout_url?: string | null;
  error?: string;
}

export interface AuthUserResponse {
  user?: AuthUser | null;
  sso_sub?: string;
  email?: string;
}

export interface SsoAppContext {
  id: string;
  origin: string;
  redirect_uri: string;
  next?: string | null;
  issued_at?: number;
}

export interface SsoExchangeResponse extends AuthUserResponse {
  access_token?: string;
  refresh_token?: string;
  id_token?: string;
  expires_in?: number;
  expires_at?: number;
  refresh_token_expires_in?: number;
  scope?: string;
  gorth_app?: SsoAppContext & Record<string, unknown>;
  error?: string;
}

export interface AuthContext {
  authenticated: true;
  verifiedBy: "better-auth" | "single-sign-on";
  user: {
    id: string;
    email: string;
    name: string | null;
    username: string | null;
    image: string | null;
    status: "active" | "inactive" | "suspended" | "deleted";
  };
  app: Record<string, unknown> | null;
  scopes: string[];
  sessionId: string | null;
  localRole: string | null;
}

export interface Session {
  auth: AuthContext;
}

export type Binding = HonoBinding<Session>;

export interface AppSessionCredentials {
  id: string;
  subject: string;
  sid: string;
  createdAt: number;
  expiresAt: number;
  user: Pick<
    import("@/database/schema").UserRow,
    | "id"
    | "externalUserId"
    | "name"
    | "email"
    | "username"
    | "image"
    | "status"
    | "role"
    | "bannedAt"
    | "deletedAt"
  >;
  credentials: { accessToken: string };
}
