// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — the reactive refresh interceptor triggers on any
// HTTP 401 (the Agora server's response for an expired/invalid access token) and never on 403.
// Upstream refreshes on a *bare* 401/403 (one with no error `code`), but every Agora error
// carries a `code`, and the Agora server reserves 403 for genuine authorization denials
// (members-only spaces, ownership/operator gates); 401 means "credentials expired", which is
// the correct, spec-compliant trigger for a token refresh (RFC 9110 / RFC 6750).
// Also installs ONE interceptor pair on the shared client for all mounts of the hook, where
// upstream adds a pair per mount (an upstream bug fix we carry — divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useEffect } from "react";
import type { AxiosInstance } from "axios";
import { axiosPrivate } from "./axios";
import { refreshAccessToken } from "./refreshAccessToken";
import { getAuthorizedToken } from "./authGate";
import { useAuth } from "../hooks/auth";
import {
  SUSPENDED_ERROR_CODE,
  SuspendedError,
} from "../errors/SuspendedError";

// Agora: ONE interceptor pair on the shared client, however many components
// use this hook. Each mount used to add its own pair, and about 150 hooks in this package call it:
// a list of 20 post cards with a reaction hook each (which mounts it twice) put 40 pairs on
// the client, every one run on every request and every failure. Only the first to see a
// request did anything (the rest found the `Authorization` header or the `sent` flag
// already set), so the extra pairs were pure cost, and on a 401 each of them was a chance
// for a second refresh. The pair is installed by the first mount and ejected by the last,
// and reads the token and the refresher from `latest`, which every mount keeps current, so
// it can never hold a stale closure.
type Refresher = ReturnType<typeof useAuth>["requestNewAccessToken"];

const latest: {
  accessToken: string | null | undefined;
  requestNewAccessToken: Refresher | undefined;
} = { accessToken: undefined, requestNewAccessToken: undefined };

let mounts = 0;
let installed: { request: number; response: number } | null = null;

function install(): void {
  const requestIntercept = axiosPrivate.interceptors.request.use(
    async (config) => {
      if (config.headers["Authorization"]) return config;

      // Awaited, not read from this closure. A request fired on mount runs
      // through an interceptor registered before the bootstrap resolved, so
      // `accessToken` here is null and stays null — see authGate.ts. The gate
      // resolves immediately once auth is ready (and instantly when no
      // provider armed it), so this costs nothing after cold start.
      const token = await getAuthorizedToken(latest.accessToken);

      // No token means genuinely signed out, so send no header at all.
      //
      // This used to emit the literal string `Bearer null`, which was
      // load-bearing before the auth gate existed: a cold-load request left
      // before the token was known, and `requireUserAuth` answers a bare 403
      // to a BAD header but 401 to a MISSING one — and only the 403 drove the
      // refresh-and-retry below. The sentinel was what made recovery fire.
      //
      // The gate removed the premise (requests now wait, so a null token
      // means signed out rather than not-yet-known), and the response
      // interceptor below now treats a bare 401 exactly like a bare 403, so
      // the recovery path survives without it. This also matches what
      // `baseApi.prepareHeaders` has always done on the RTK Query side.
      //
      // Emitting it blocked a server-side fix: `optionalUserAuth` currently
      // tolerates any unverifiable token, which is why an expired one degrades
      // silently to stranger-data. It can only be tightened to reject bad
      // tokens once clients stop sending `null` on public routes, or every
      // signed-out visitor would get a 403 instead of public content.
      if (token) {
        config.headers["Authorization"] = `Bearer ${token}`;
      }
      return config;
    },
    (error) => Promise.reject(error)
  );

  const responseIntercept = axiosPrivate.interceptors.response.use(
    (response) => response,
    async (error) => {
      const prevRequest = error?.config;
      const status = error?.response?.status;
      const data = error?.response?.data;

      // A suspension 403 must be discriminated BEFORE the refresh branch
      // below. Otherwise a blocked write would spuriously rotate the token and
      // silently retry the request. Reject with a typed, catchable error
      // carrying reason/endDate instead.
      if (status === 403 && data?.code === SUSPENDED_ERROR_CODE) {
        return Promise.reject(
          new SuspendedError({
            message: data?.error,
            reason: data?.reason ?? null,
            endDate: data?.endDate ?? null,
          })
        );
      }

      // Agora: 401 = expired/invalid access token → refresh and retry. Upstream keys this
      // off a *bare* 401/403 (no error `code`); every Agora error carries a `code`, so that
      // test would never fire, and an Agora 403 is an authorization denial that a refresh
      // cannot fix (refreshing would only spam the refresh endpoint).
      const isAuthFailure = status === 401;
      if (isAuthFailure && !prevRequest?.sent) {
        prevRequest.sent = true;

        // Agora: a refresher that throws means "no new token" (as before the sync).
        const newAccessToken = await refreshAccessToken(
          latest.requestNewAccessToken
        ).catch(() => undefined);
        if (!newAccessToken) {
          return Promise.reject(error);
        }

        prevRequest.headers["Authorization"] = `Bearer ${newAccessToken}`;
        return axiosPrivate(prevRequest);
      }
      return Promise.reject(error);
    }
  );

  installed = { request: requestIntercept, response: responseIntercept };
}

function uninstall(): void {
  if (!installed) return;
  axiosPrivate.interceptors.request.eject(installed.request);
  axiosPrivate.interceptors.response.eject(installed.response);
  installed = null;
}

const useAxiosPrivate = (): AxiosInstance => {
  const { accessToken, requestNewAccessToken } = useAuth();

  // Declared before the mount effect, so the first mount's values are in place before the
  // pair exists. Every mount reads the same auth context, so the last writer is as right
  // as any.
  useEffect(() => {
    latest.accessToken = accessToken;
    latest.requestNewAccessToken = requestNewAccessToken;
  }, [accessToken, requestNewAccessToken]);

  useEffect(() => {
    mounts += 1;
    if (mounts === 1) install();
    return () => {
      mounts -= 1;
      if (mounts === 0) uninstall();
    };
  }, []);

  return axiosPrivate;
};

export default useAxiosPrivate;
