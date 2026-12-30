// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — base URL injected at runtime (see config/runtime.ts)
// and module-level auth transport (divergence #8): the Agora server requires a JWT on all content
// routes, so both instances attach the current access token (through upstream's auth gate, so
// boot-time requests wait for it) and retry once through the shared single-flight refresh on 401.
// Divergence #11: a default request timeout (uploads exempt; a request's own timeout wins).
// Divergence #16: the Agora server's refusals (user/suspended with its `restriction`,
// auth/signups-closed, security/address-blocked) become typed errors on both instances, and a
// locked member's requests are rejected before they are sent (helpers/restrictionState.ts).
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
import { toRefusalError } from "../errors/restrictionErrors";
import { SuspendedError } from "../errors/SuspendedError";
import {
  gateLockedRequest,
  noteSuspendedError,
  settleLockProbe,
} from "../helpers/restrictionState";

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
    // Divergence #16: a locked member's request would only be refused, so it is not sent.
    // Decided once per request: a 401 retry comes through here again.
    const gated = config as { agoraLockChecked?: boolean; agoraLockProbe?: boolean };
    if (!gated.agoraLockChecked) {
      gated.agoraLockChecked = true;
      const gate = gateLockedRequest(config.url);
      if (gate.reject) return Promise.reject(gate.reject);
      if (gate.probe) gated.agoraLockProbe = true;
    }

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
    (response) => {
      if ((response.config as { agoraLockProbe?: boolean })?.agoraLockProbe) {
        settleLockProbe("answered");
      }
      return response;
    },
    async (error) => {
      const prevRequest = error?.config;

      // Divergence #16: the server's refusals as typed errors, on the public instance too.
      // They are 403s, so the 401 refresh below is never reached for them. (A request this
      // gate rejected itself arrives here as a SuspendedError with no response: passed on.)
      const status = error?.response?.status;
      const refusal = toRefusalError(status, error?.response?.data);
      const isProbe = Boolean(prevRequest?.agoraLockProbe);
      if (refusal instanceof SuspendedError) {
        noteSuspendedError(refusal, prevRequest?.url);
        if (isProbe) settleLockProbe(refusal.kind === "locked" ? "locked" : "answered");
        return Promise.reject(refusal);
      }
      if (isProbe && status !== 401) {
        // Served or refused for another reason means the lock is over; no answer, a blocked
        // network or a server that could not check (5xx) means we still do not know.
        settleLockProbe(
          status !== undefined && status < 500 && !refusal ? "answered" : "unknown",
        );
      }
      if (refusal) return Promise.reject(refusal);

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
