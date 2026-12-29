// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — base URL injected at runtime (see config/runtime.ts)
// and module-level auth transport (divergence #8): the Agora server requires a JWT on all content
// routes, so both instances attach the current access token (through upstream's auth gate, so
// boot-time requests wait for it) and retry once through the shared single-flight refresh on 401.
// Divergence #11: a default request timeout (uploads exempt; a request's own timeout wins).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.

import axios from "axios";
import {
  getApiBaseUrl,
  getRequestTimeout,
  getAccessToken,
  hasTokenRefresher,
  getTokenRefresher,
} from "./runtime";
import { getAuthorizedToken } from "./authGate";
import { refreshAccessToken } from "./refreshAccessToken";

/**
 * Upstream's default timeout, kept exported for compatibility. Agora applies the
 * runtime-configurable value instead (`setRequestTimeout` in config/runtime.ts,
 * divergence #11), which defaults to this same 30 seconds.
 */
export const REQUEST_TIMEOUT_MS = 30_000;

// Base URL is read LAZILY per request (the consuming app sets it via <ReplykeProvider baseUrl>),
// so a request interceptor stamps `baseURL` on every call rather than baking it at module load.
// Upstream's eager `BASE_URL` constant is deliberately not exported — use getApiBaseUrl().
const withRuntimeBaseUrl = (instance: ReturnType<typeof axios.create>) => {
  instance.interceptors.request.use((config) => {
    config.baseURL = getApiBaseUrl();
    // Default timeout (see config/runtime.ts). A caller's own `timeout` wins; axios's
    // default is 0, so 0 means "not set". Uploads are exempt.
    const isUpload = typeof FormData !== "undefined" && config.data instanceof FormData;
    if (!config.timeout && !isUpload) config.timeout = getRequestTimeout();
    return config;
  });
  return instance;
};

// /auth/ requests are exempt from the gate AND the 401-refresh, but DO still carry the token
// when one is available: the boot refresh itself flows through the public instance BEFORE the
// gate opens (waiting on it would stall the SDK for the gate's ready timeout), a failed
// sign-in's 401 must never trigger a refresh, and authed auth routes (change-password,
// request/confirm-account-deletion) require `requireAuth` server-side, so they still need the
// bearer header. Known limitation: because the response-side guard below stays a blanket /auth/
// match, those authed routes get the token but not refresh-and-retry on 401 — an expired token
// at call time surfaces to the caller as-is.
const isAuthPath = (url: string | undefined): boolean => (url ?? "").includes("/auth/");

/** Agora divergence #8 — token attach (via upstream's auth gate) + reactive 401 refresh, at
 *  module level so hooks on the public instance (and code outside useAxiosPrivate's lifecycle)
 *  are covered. Exported for tests. */
export const withAuthTransport = (instance: ReturnType<typeof axios.create>) => {
  instance.interceptors.request.use(async (config) => {
    if (config.headers["Authorization"]) {
      // A header that is already there is not ours to replace — on a retry either. It is
      // useAxiosPrivate's (whose own handler owns that retry) or a caller speaking for another
      // identity: upstream's push reconciliation binds a NON-active account this way, and
      // retrying it with a refreshed token would re-send it as the ACTIVE account.
      (config as { agoraCallerAuth?: boolean }).agoraCallerAuth = true;
      return config;
    }
    // The gate waits for the auth bootstrap and rotates a near-expiry token; while it is
    // disarmed (no provider mounted) it hands back the registered token untouched.
    const token = isAuthPath(config.url)
      ? getAccessToken()
      : await getAuthorizedToken(getAccessToken());
    if (token) config.headers["Authorization"] = `Bearer ${token}`;
    return config;
  });

  instance.interceptors.response.use(
    (response) => response,
    async (error) => {
      const prevRequest = error?.config;
      if (
        error?.response?.status === 401 &&
        prevRequest &&
        !prevRequest.sent &&
        // Never a request that arrived with its own header; see the request interceptor.
        !prevRequest.agoraCallerAuth &&
        !isAuthPath(prevRequest.url) &&
        // Transparent until initializeAuthThunk registers a refresher (boot, core-only, tests) —
        // useAxiosPrivate's hook-level handler still owns the retry in that window.
        hasTokenRefresher()
      ) {
        // `sent` is shared with useAxiosPrivate's handler: one refresh+retry per request, ever.
        prevRequest.sent = true;
        // Upstream's single-flight (config/refreshAccessToken.ts). It is shared with callers
        // whose refresher throws, so a rejection here means "no new token", not a new error.
        let newAccessToken: string | undefined;
        try {
          newAccessToken = await refreshAccessToken(getTokenRefresher());
        } catch {
          newAccessToken = undefined;
        }
        if (!newAccessToken) return Promise.reject(error);
        prevRequest.headers["Authorization"] = `Bearer ${newAccessToken}`;
        return instance(prevRequest);
      }
      return Promise.reject(error);
    },
  );

  return instance;
};

// withRuntimeBaseUrl FIRST so its handler stays request handlers[0] (asserted in tests) and the
// auth request interceptor (LIFO) runs before it; withAuthTransport's response handler then runs
// before useAxiosPrivate's (FIFO).
const axiosInstance = withAuthTransport(withRuntimeBaseUrl(axios.create()));

export const axiosPrivate = withAuthTransport(
  withRuntimeBaseUrl(axios.create({ headers: { "Content-Type": "application/json" } })),
);

export default axiosInstance;
