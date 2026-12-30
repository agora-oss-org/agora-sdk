// New in the Agora fork — no upstream counterpart.
// Agora-only tests: typed refusals and the locked gate on the transport (divergence #16).
import { describe, it, expect, vi, afterEach, beforeEach } from "vitest";
import axios from "axios";
import type { InternalAxiosRequestConfig } from "axios";

import { withAuthTransport } from "./axios";
import {
  registerAccessTokenGetter,
  registerTokenRefresher,
  __resetAuthTransportForTests,
} from "./runtime";
import { resetAuthGate } from "./authGate";
import {
  stubAxiosAdapter,
  okAxiosResponse,
  axiosErrorWithStatus,
  type AxiosAdapter,
} from "../test-utils";
import { SuspendedError, isSuspendedError } from "../errors/SuspendedError";
import {
  SignupsClosedError,
  AddressBlockedError,
  isSignupsClosedError,
  isAddressBlockedError,
} from "../errors/restrictionErrors";
import {
  LOCK_RECHECK_MS,
  getRestrictionSnapshot,
  resetRestrictionState,
  subscribeRestrictionsStale,
} from "../helpers/restrictionState";

/** A token whose `sub` the gate can read. Not signed: nothing here verifies it. */
const tokenFor = (sub: string) => `h.${btoa(JSON.stringify({ sub }))}.s`;

const suspendedBody = (restriction?: unknown) => ({
  error: "This account is suspended and cannot perform this action.",
  code: "user/suspended",
  reason: "Scripted requests.",
  endDate: "2099-01-14T00:00:00.000Z",
  ...(restriction ? { restriction } : {}),
});
const LOCKED = { id: "r-1", kind: "locked", category: "automated_activity" };

function makeInstance(adapter: AxiosAdapter) {
  const instance = withAuthTransport(axios.create());
  stubAxiosAdapter(instance, adapter);
  return instance;
}

const refusing = (status: number, body: unknown) =>
  vi.fn(async (config: InternalAxiosRequestConfig) => {
    throw axiosErrorWithStatus(status, body, config);
  });

let refresher: ReturnType<typeof vi.fn<[], Promise<string>>>;

beforeEach(() => {
  refresher = vi.fn(async () => "new-token");
  registerTokenRefresher(refresher as never);
  registerAccessTokenGetter(() => tokenFor("user-1"));
});

afterEach(() => {
  vi.useRealTimers();
  __resetAuthTransportForTests();
  resetAuthGate();
  resetRestrictionState();
  vi.restoreAllMocks();
});

describe("transport — typed refusals (Agora)", () => {
  it("reads the restriction of a user/suspended refusal, without a refresh or a retry", async () => {
    const adapter = refusing(403, suspendedBody({ id: "r-9", kind: "suspended", category: "spam" }));
    const instance = makeInstance(adapter);

    const err = await instance.post("/p/entities", {}).catch((e) => e);

    expect(err).toBeInstanceOf(SuspendedError);
    expect(err).toMatchObject({
      reason: "Scripted requests.",
      endDate: "2099-01-14T00:00:00.000Z",
      kind: "suspended",
      restrictionId: "r-9",
      category: "spam",
    });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresher).not.toHaveBeenCalled();
    // Suspended, not locked: the next request is still sent.
    await instance.get("/p/entities").catch(() => undefined);
    expect(adapter).toHaveBeenCalledTimes(2);
  });

  it("leaves kind, restrictionId and category undefined when the server sends no restriction", async () => {
    const instance = makeInstance(refusing(403, suspendedBody()));

    const err = await instance.post("/p/entities", {}).catch((e) => e);

    expect(isSuspendedError(err)).toBe(true);
    expect(err.kind).toBeUndefined();
    expect(err.restrictionId).toBeUndefined();
    expect(err.category).toBeUndefined();
    expect(getRestrictionSnapshot().lockedUserId).toBeNull();
  });

  it("reads an unknown kind as locked and an unknown category as other", async () => {
    const instance = makeInstance(
      refusing(403, suspendedBody({ id: "r-2", kind: "frozen", category: "novel" })),
    );

    const err = await instance.get("/p/entities").catch((e) => e);

    expect(err).toMatchObject({ kind: "locked", category: "other" });
  });

  it.each([
    ["auth/signups-closed", SignupsClosedError, isSignupsClosedError],
    ["security/address-blocked", AddressBlockedError, isAddressBlockedError],
  ] as const)("turns %s into a typed error, without a refresh or a retry", async (code, Type, guard) => {
    const adapter = refusing(403, { error: "Refused.", code });
    const instance = makeInstance(adapter);

    const err = await instance.post("/p/auth/sign-up", {}).catch((e) => e);

    expect(err).toBeInstanceOf(Type);
    expect(guard(err)).toBe(true);
    expect(err.message).toBe("Refused.");
    expect(err.response).toEqual({ status: 403, data: { error: "Refused.", code } });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect(refresher).not.toHaveBeenCalled();
  });

  it("leaves any other 403 as it was", async () => {
    const instance = makeInstance(refusing(403, { error: "No.", code: "space/members-only" }));

    const err = await instance.get("/p/spaces/s1").catch((e) => e);

    expect(err.response.status).toBe(403);
    expect(isSuspendedError(err)).toBe(false);
  });
});

describe("transport — a locked member (Agora)", () => {
  /** Refuses as locked until `open` is set, then serves. */
  function lockedServer() {
    const state = { open: false };
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
      const url = config.url ?? "";
      if (state.open || url.includes("/auth/") || url.includes("/restrictions/")) {
        return okAxiosResponse({ ok: true }, 200, config);
      }
      throw axiosErrorWithStatus(403, suspendedBody(LOCKED), config);
    });
    return { state, adapter };
  }

  it("stops sending after a locked refusal, and rejects with the same error", async () => {
    const { adapter } = lockedServer();
    const instance = makeInstance(adapter);
    const stale = vi.fn();
    const unsubscribe = subscribeRestrictionsStale(stale);

    await instance.get("/p/entities").catch(() => undefined);
    expect(getRestrictionSnapshot().lockedUserId).toBe("user-1");
    expect(stale).toHaveBeenCalledTimes(1);

    const err = await instance.get("/p/app-notifications").catch((e) => e);

    expect(adapter).toHaveBeenCalledTimes(1);
    expect(err).toBeInstanceOf(SuspendedError);
    expect(err).toMatchObject({
      kind: "locked",
      restrictionId: "r-1",
      category: "automated_activity",
      reason: "Scripted requests.",
    });
    expect(refresher).not.toHaveBeenCalled();
    unsubscribe();
  });

  it("keeps sign-out, refresh and the restriction routes open", async () => {
    const { adapter } = lockedServer();
    const instance = makeInstance(adapter);
    await instance.get("/p/entities").catch(() => undefined);

    await expect(instance.post("/p/auth/sign-out", {})).resolves.toMatchObject({ status: 200 });
    await expect(instance.post("/p/auth/request-new-access-token", {})).resolves.toBeTruthy();
    await expect(instance.get("/p/restrictions/me")).resolves.toBeTruthy();
    await expect(instance.post("/p/restrictions/r-1/appeals", {})).resolves.toBeTruthy();
    expect(adapter).toHaveBeenCalledTimes(5);
  });

  it("lets one request through after the recheck time, and stays locked when it is refused", async () => {
    vi.useFakeTimers();
    const { adapter } = lockedServer();
    const instance = makeInstance(adapter);
    await instance.get("/p/entities").catch(() => undefined);

    vi.advanceTimersByTime(LOCK_RECHECK_MS + 1);
    await instance.get("/p/entities").catch(() => undefined); // the probe
    expect(adapter).toHaveBeenCalledTimes(2);

    await instance.get("/p/entities").catch(() => undefined);
    expect(adapter).toHaveBeenCalledTimes(2);
    expect(getRestrictionSnapshot().lockedUserId).toBe("user-1");
  });

  it("unlocks when the probe is served", async () => {
    vi.useFakeTimers();
    const { adapter, state } = lockedServer();
    const instance = makeInstance(adapter);
    await instance.get("/p/entities").catch(() => undefined);

    state.open = true;
    // Before the recheck time nothing is sent, even though the server would now serve it.
    await instance.get("/p/entities").catch(() => undefined);
    expect(adapter).toHaveBeenCalledTimes(1);

    vi.advanceTimersByTime(LOCK_RECHECK_MS + 1);
    await expect(instance.get("/p/entities")).resolves.toBeTruthy();
    expect(getRestrictionSnapshot().lockedUserId).toBeNull();
    await expect(instance.get("/p/entities")).resolves.toBeTruthy();
    expect(adapter).toHaveBeenCalledTimes(3);
  });

  it("does not hold another account to the lock", async () => {
    const { adapter, state } = lockedServer();
    const instance = makeInstance(adapter);
    await instance.get("/p/entities").catch(() => undefined);

    registerAccessTokenGetter(() => tokenFor("user-2"));
    state.open = true;

    await expect(instance.get("/p/entities")).resolves.toBeTruthy();
    expect(getRestrictionSnapshot().lockedUserId).toBeNull();
  });

  it("lifts the lock when its end date has passed", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
    const state = { open: false };
    const adapter = vi.fn(async (config: InternalAxiosRequestConfig) => {
      if (state.open) return okAxiosResponse({ ok: true }, 200, config);
      throw axiosErrorWithStatus(
        403,
        { ...suspendedBody(LOCKED), endDate: "2026-12-30T00:00:10.000Z" },
        config,
      );
    });
    const instance = makeInstance(adapter);
    await instance.get("/p/entities").catch(() => undefined);

    state.open = true;
    vi.setSystemTime(new Date("2026-12-30T00:00:11.000Z"));

    await expect(instance.get("/p/entities")).resolves.toBeTruthy();
  });
});
