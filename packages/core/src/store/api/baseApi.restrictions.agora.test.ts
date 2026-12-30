// New in the Agora fork — no upstream counterpart.
// Agora-only tests: the locked gate on the RTK Query transport (divergence #16).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import type { BaseQueryApi } from "@reduxjs/toolkit/query";

import { dynamicBaseQuery } from "./baseApi";
import {
  registerAccessTokenGetter,
  registerTokenRefresher,
  __resetAuthTransportForTests,
} from "../../config/runtime";
import { stubFetchMock } from "../../test-utils";
import { resetAuthGate } from "../../config/authGate";
import {
  LOCK_RECHECK_MS,
  getRestrictionSnapshot,
  resetRestrictionState,
} from "../../helpers/restrictionState";

const token = `h.${btoa(JSON.stringify({ sub: "user-1" }))}.s`;

const api = {
  getState: () => ({ replyke: { auth: { accessToken: token } } }),
  dispatch: vi.fn(),
  signal: new AbortController().signal,
  abort: vi.fn(),
  extra: undefined,
  endpoint: "test",
  type: "query",
  forced: false,
  queryCacheKey: "test",
} as never as BaseQueryApi;

const jsonResponse = (body: unknown, status: number) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });

const lockedBody = {
  error: "This account is suspended and cannot perform this action.",
  code: "user/suspended",
  reason: "Scripted requests.",
  endDate: null,
  restriction: { id: "r-1", kind: "locked", category: "automated_activity" },
};

let refresher: ReturnType<typeof vi.fn<[], Promise<string | undefined>>>;

beforeEach(() => {
  registerAccessTokenGetter(() => token);
  refresher = vi.fn(async () => "fresh" as string | undefined);
  registerTokenRefresher(refresher);
});

afterEach(() => {
  vi.useRealTimers();
  __resetAuthTransportForTests();
  resetAuthGate();
  resetRestrictionState();
  vi.unstubAllGlobals();
});

describe("dynamicBaseQuery — a locked member (Agora)", () => {
  it("answers locally with the server's refusal once locked, and sends nothing", async () => {
    const fetchMock = vi.fn(async () => jsonResponse(lockedBody, 403));
    stubFetchMock(fetchMock);

    const first = await dynamicBaseQuery("/p/entities", api, {});
    expect(first.error).toMatchObject({ status: 403, data: { code: "user/suspended" } });
    expect(getRestrictionSnapshot().lockedUserId).toBe("user-1");

    const second = await dynamicBaseQuery({ url: "/p/app-notifications" }, api, {});

    expect(fetchMock).toHaveBeenCalledTimes(1);
    expect(second.error).toEqual({ status: 403, data: lockedBody });
    expect(refresher).not.toHaveBeenCalled();
  });

  it("does not lock for a suspension, so reads are still sent", async () => {
    const fetchMock = vi.fn(async () =>
      jsonResponse({ ...lockedBody, restriction: { ...lockedBody.restriction, kind: "suspended" } }, 403),
    );
    stubFetchMock(fetchMock);

    await dynamicBaseQuery("/p/entities", api, {});
    await dynamicBaseQuery("/p/entities", api, {});

    expect(fetchMock).toHaveBeenCalledTimes(2);
    expect(getRestrictionSnapshot().lockedUserId).toBeNull();
  });

  it("unlocks when the request let through after the recheck time is served", async () => {
    vi.useFakeTimers();
    const fetchMock = vi
      .fn()
      .mockResolvedValueOnce(jsonResponse(lockedBody, 403))
      .mockResolvedValue(jsonResponse({ ok: true }, 200));
    stubFetchMock(fetchMock);
    await dynamicBaseQuery("/p/entities", api, {});

    vi.advanceTimersByTime(LOCK_RECHECK_MS + 1);
    const probe = await dynamicBaseQuery("/p/entities", api, {});

    expect(probe.data).toEqual({ ok: true });
    expect(getRestrictionSnapshot().lockedUserId).toBeNull();
  });
});
