// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — resolve the API base URL at request time
// via a dynamic fetchBaseQuery so the injected baseUrl always wins; divergence #8: retry
// once through the shared refresh on 401.
// Divergence #11: the same default request timeout as the axios clients.
// Divergence #16: a locked member's request is answered locally with the refusal the server
// would send, and a user/suspended refusal is reported to helpers/restrictionState.ts.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { createApi, fetchBaseQuery } from "@reduxjs/toolkit/query/react";
import {
  getApiBaseUrl,
  getRequestTimeout,
  hasTokenRefresher,
  getTokenRefresher,
} from "../../config/runtime";
import { getAuthorizedToken } from "../../config/authGate";
import { refreshAccessToken } from "../../config/refreshAccessToken";
import { SUSPENDED_ERROR_CODE } from "../../errors/SuspendedError";
import { suspendedErrorFromBody } from "../../errors/restrictionErrors";
import {
  gateLockedRequest,
  noteSuspendedError,
  settleLockProbe,
} from "../../helpers/restrictionState";

// Type for state that includes replyke namespace
// Used by prepareHeaders to access auth token from namespaced state
interface StateWithReplyke {
  replyke: {
    auth: {
      accessToken: string | null;
    };
  };
}

const prepareHeaders = async (
  headers: Headers,
  { getState }: { getState: () => unknown }
) => {
  // Add Content-Type header
  headers.set('Content-Type', 'application/json');

  // Get access token from namespaced Redux state
  const state = getState() as StateWithReplyke;
  const stateToken = state.replyke?.auth?.accessToken ?? null;

  // Wait for the auth bootstrap before deciding whether there is a token,
  // and rotate one that is about to expire. Without this, a query firing on
  // mount is cached under an args-only key with whatever the server returns
  // to a stranger — and RTK Query has no reason to refetch when the token
  // lands, since the args never changed. Resolves immediately once auth is
  // ready, and instantly when no provider armed the gate (unit tests,
  // direct `baseApi` dispatches).
  const accessToken = await getAuthorizedToken(stateToken);

  // Add Authorization header if we have a token
  if (accessToken) {
    headers.set('Authorization', `Bearer ${accessToken}`);
  }

  return headers;
};

// Base URL is injected at runtime (config/runtime.ts), so resolve it per request rather than at
// store-creation time: build fetchBaseQuery on each call with the current base URL. Typed as
// fetchBaseQuery's own return so injected endpoints keep their request/response/meta inference.
// Agora divergence #8: retry once through the shared single-flight refresh on 401 (RTK Query
// has no reactive refresh path of its own). Exported for tests.
export const dynamicBaseQuery: ReturnType<typeof fetchBaseQuery> = async (
  args,
  api,
  extraOptions
) => {
  const run = () =>
    fetchBaseQuery({
      baseUrl: getApiBaseUrl(),
      prepareHeaders,
      // Same default as the axios clients (config/runtime.ts); 0 means no timeout.
      timeout: getRequestTimeout() || undefined,
    })(args, api, extraOptions);

  // Divergence #16: not sent while the member is locked (see helpers/restrictionState.ts).
  const url = typeof args === "string" ? args : args.url;
  const gate = gateLockedRequest(url);
  if (gate.reject) {
    return {
      error: {
        status: 403,
        data: {
          error: gate.reject.message,
          code: SUSPENDED_ERROR_CODE,
          reason: gate.reject.reason,
          endDate: gate.reject.endDate,
          restriction: {
            id: gate.reject.restrictionId ?? null,
            kind: gate.reject.kind,
            category: gate.reject.category,
          },
        },
      },
    };
  }

  let result = await run();
  const refusedBody = result.error?.data as { code?: string } | undefined;
  if (result.error?.status === 403 && refusedBody?.code === SUSPENDED_ERROR_CODE) {
    const refusal = suspendedErrorFromBody(refusedBody);
    noteSuspendedError(refusal, url);
    if (gate.probe) settleLockProbe(refusal.kind === "locked" ? "locked" : "answered");
  } else if (gate.probe && result.error?.status !== 401) {
    const status = result.error?.status;
    settleLockProbe(
      !result.error || (typeof status === "number" && status < 500 && status !== 403)
        ? "answered"
        : "unknown",
    );
  }
  if (result.error?.status === 401 && hasTokenRefresher()) {
    const newAccessToken = await refreshAccessToken(getTokenRefresher()).catch(
      () => undefined
    );
    // prepareHeaders re-reads the rotated token (state / the gate) on the re-run.
    if (newAccessToken) result = await run();
    if (gate.probe) settleLockProbe(result.error ? "unknown" : "answered");
  }
  return result;
};

// Create the base API slice
export const baseApi = createApi({
  reducerPath: 'replykeApi',
  baseQuery: dynamicBaseQuery,
  tagTypes: [
    'AppNotification',
    'Collection',
    'CollectionEntities',
    'User',
    'Entity',
    'Space',
    'TableRow',
    'NotificationPreferences',
    // Future tag types:
    // 'Comment',
  ],
  endpoints: () => ({}), // Endpoints will be injected by feature APIs
});

// Export hooks for use in components (will be populated by injected endpoints)
export const {} = baseApi;

// Exports for integration mode (users who have their own Redux store)
export const replykeApiReducer = baseApi.reducer;
export const replykeApiMiddleware = baseApi.middleware;
