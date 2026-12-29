// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — resolve the API base URL at request time
// via a dynamic fetchBaseQuery so the injected baseUrl always wins; divergence #8: retry
// once through the shared refresh on 401.
// Divergence #11: the same default request timeout as the axios clients.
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

  let result = await run();
  if (result.error?.status === 401 && hasTokenRefresher()) {
    const newAccessToken = await refreshAccessToken(getTokenRefresher()).catch(
      () => undefined
    );
    // prepareHeaders re-reads the rotated token (state / the gate) on the re-run.
    if (newAccessToken) result = await run();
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
