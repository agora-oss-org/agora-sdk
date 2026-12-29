// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — runtime-injectable API base URL, the
// email-link redirect origin sent with native-auth email requests, and the auth
// transport registry (token getter / token refresher — divergence #8).
// Divergence #11: the default request timeout (setRequestTimeout / getRequestTimeout).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
//
// Single source of truth for the API base URL, read LAZILY (per request) so the consuming app can
// set it explicitly via <ReplykeProvider baseUrl={...}> before any request fires. The SDK no longer
// sniffs env vars — each platform (Vite/CRA/RN/Node) parses its own env and passes the value in.

import { getEnvVar } from "../utils/env";

const DEFAULT_API_BASE_URL = "http://localhost:4000/v7";

let apiBaseUrl = DEFAULT_API_BASE_URL;

/** Set the API base URL. Called by ReplykeProvider from its `baseUrl` prop. No-op for empty values. */
export function setApiBaseUrl(url: string | null | undefined): void {
  if (url) apiBaseUrl = url;
}

/** Current API base URL (e.g. https://host/v7). Read lazily by axios/RTK-Query/fetch consumers. */
export function getApiBaseUrl(): string {
  return apiBaseUrl;
}

// ── Request timeout (Agora addition) ─────────────────────────────────────────
// The SDK's HTTP clients had no timeout, so a request to a server that never answered hung
// for good: boot sat on the auth latch and an external sign-in never ended. Every request
// now gives up after this long. Uploads (FormData bodies) are exempt, since a large file on
// a slow connection legitimately takes longer.
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000;

let requestTimeoutMs = DEFAULT_REQUEST_TIMEOUT_MS;

/** Set how long a request may take, in ms. `0` turns the timeout off. Ignores invalid values. */
export function setRequestTimeout(ms: number): void {
  if (Number.isFinite(ms) && ms >= 0) requestTimeoutMs = ms;
}

/** Current request timeout in ms (`0` = none). */
export function getRequestTimeout(): number {
  return requestTimeoutMs;
}

/** socket.io origin derived from the base URL (strips the /v7 path). */
export function getSocketUrl(): string {
  try {
    return new URL(apiBaseUrl).origin;
  } catch {
    return "http://localhost:4000";
  }
}

/** Origin sent as `emailRedirectTo` with sign-up / request-password-reset /
 *  send-verification-email requests, so the server's emailed links return the user to the
 *  front-end that initiated them (multi-front-end deployments). Resolution: the
 *  AGORA_EMAIL_REDIRECT_TO env var (VITE_-/REACT_APP_-prefixed, via getEnvVar) →
 *  window.location.origin → undefined — callers must then OMIT the field so the server
 *  falls back to its own AUTH_EMAIL_LINK_BASE default (never send it empty). */
export function getEmailRedirectTo(): string | undefined {
  const fromEnv = getEnvVar("AGORA_EMAIL_REDIRECT_TO");
  if (fromEnv) return fromEnv;
  if (
    typeof window !== "undefined" &&
    window.location?.origin &&
    window.location.origin !== "null" // opaque origin (sandboxed iframe / file://)
  ) {
    return window.location.origin;
  }
  return undefined;
}

// ── Auth transport registry (divergence #8) ──────────────────────────────────
// The Agora server requires a JWT on all content routes (no public reads). The module-level
// transport (config/axios.ts, store/api/baseApi.ts) needs the current access token and a way
// to refresh it, but importing the store from here would be circular
// (store → slices → config/axios → runtime), so initializeAuthThunk registers callbacks.
//
// The boot latch and the single-flight refresh that used to live here dissolved into
// upstream's config/authGate.ts and config/refreshAccessToken.ts in the v7.13.5 sync.

let accessTokenGetter: (() => string | null) | null = null;

/** Register how the transport layer reads the current access token.
 *  Registered by initializeAuthThunk with the live store's getState. */
export function registerAccessTokenGetter(fn: () => string | null): void {
  accessTokenGetter = fn;
}

/** Current access token, or null when signed out / nothing registered yet. */
export function getAccessToken(): string | null {
  return accessTokenGetter ? accessTokenGetter() : null;
}

let tokenRefresher: (() => Promise<string | undefined>) | null = null;

/** Register how the transport layer refreshes the access token. Registered by
 *  initializeAuthThunk (the one place with projectId + dispatch in scope before any
 *  content request can fire). Must resolve undefined when refresh is impossible. */
export function registerTokenRefresher(fn: () => Promise<string | undefined>): void {
  tokenRefresher = fn;
}

export function hasTokenRefresher(): boolean {
  return tokenRefresher !== null;
}

/** The registered refresher, for passing to the shared single-flight in
 *  config/refreshAccessToken.ts. Undefined until initializeAuthThunk registers one. */
export function getTokenRefresher(): (() => Promise<string | undefined>) | undefined {
  return tokenRefresher ?? undefined;
}

/** Test-only: clear the registered callbacks. */
export function __resetAuthTransportForTests(): void {
  accessTokenGetter = null;
  tokenRefresher = null;
}
