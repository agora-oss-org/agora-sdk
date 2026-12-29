import { describe, it, expect, vi, afterEach } from "vitest";
import axios from "axios";
import type { InternalAxiosRequestConfig } from "axios";

import axiosPublic, { axiosPrivate, withAuthTransport, REQUEST_TIMEOUT_MS } from "./axios";
import {
  getApiBaseUrl, getRequestTimeout,
  registerAccessTokenGetter,
  registerTokenRefresher,
  __resetAuthTransportForTests,
} from "./runtime";
import { armAuthGate, syncAuthGate, resetAuthGate } from "./authGate";
import {
  stubAxiosAdapter,
  okAxiosResponse,
  axiosErrorWithStatus,
  type AxiosAdapter,
} from "../test-utils";

describe("config/axios", () => {
  it("stamps the runtime API base URL on each request via interceptor", () => {
    // Agora divergence (#1): the base URL is injected at runtime (config/runtime.ts) and applied
    // lazily by a request interceptor, not baked onto `defaults.baseURL` at module load. There is
    // no exported BASE_URL constant; the interceptor derives it from getApiBaseUrl() per request.
    const handler = (
      axiosPrivate.interceptors.request as unknown as {
        handlers: {
          fulfilled: (c: { headers: Record<string, unknown> }) => { baseURL?: string };
        }[];
      }
    ).handlers[0].fulfilled;
    const cfg = handler({ headers: {} });
    expect(cfg.baseURL).toBe(getApiBaseUrl());
  });

  it("gives each request the default timeout, keeps a caller's own, and exempts uploads", () => {
    const handler = (
      axiosPrivate.interceptors.request as unknown as {
        handlers: {
          fulfilled: (c: { headers: Record<string, unknown>; timeout?: number; data?: unknown }) => {
            timeout?: number;
          };
        }[];
      }
    ).handlers[0].fulfilled;

    expect(handler({ headers: {}, timeout: 0 }).timeout).toBe(getRequestTimeout());
    expect(getRequestTimeout()).toBeGreaterThan(0);
    expect(handler({ headers: {}, timeout: 5_000 }).timeout).toBe(5_000);
    expect(handler({ headers: {}, timeout: 0, data: new FormData() }).timeout).toBe(0);
  });

  it("configures axiosPrivate with a JSON content type", () => {
    expect(axiosPrivate.defaults.headers["Content-Type"]).toBe("application/json");
  });

  it("exposes two distinct instances", () => {
    expect(axiosPrivate).not.toBe(axiosPublic);
  });

  it("defaults to upstream's finite request timeout", () => {
    // Without one, a connection that is accepted and never answered leaves the
    // promise pending forever. Agora divergence (#11): the value is runtime-configurable
    // (config/runtime.ts) rather than baked onto `defaults.timeout`, and defaults to
    // upstream's REQUEST_TIMEOUT_MS.
    expect(REQUEST_TIMEOUT_MS).toBeGreaterThan(0);
    expect(Number.isFinite(REQUEST_TIMEOUT_MS)).toBe(true);
    expect(getRequestTimeout()).toBe(REQUEST_TIMEOUT_MS);
  });

  it("carries that timeout into every request the public instance issues", () => {
    // Asserted through a real request so the configured value and the request
    // that actually goes out cannot drift.
    let seen: unknown;
    const restore = axiosPublic.defaults.adapter;
    stubAxiosAdapter(axiosPublic, async (config) => {
      seen = config.timeout;
      return okAxiosResponse({}, 200, config);
    });

    return axiosPublic
      .get("/anything")
      .then(() => {
        expect(seen).toBe(getRequestTimeout());
      })
      .finally(() => {
        axiosPublic.defaults.adapter = restore;
      });
  });
});

describe("withAuthTransport (divergence #8)", () => {
  afterEach(() => {
    __resetAuthTransportForTests();
    resetAuthGate();
    vi.restoreAllMocks();
  });

  /** Fresh instance so the module singletons' interceptor arrays stay untouched. */
  function makeInstance(adapter: AxiosAdapter) {
    const instance = withAuthTransport(axios.create());
    stubAxiosAdapter(instance, adapter);
    return instance;
  }

  const okAdapter = () =>
    vi.fn(async (config: InternalAxiosRequestConfig) =>
      okAxiosResponse({ ok: true }, 200, config),
    );

  /** 401s any request not yet retried; succeeds on the retry. */
  const refreshableAdapter = () =>
    vi.fn(async (config: InternalAxiosRequestConfig & { sent?: boolean }) => {
      if (config.sent) return okAxiosResponse({ ok: true }, 200, config);
      throw axiosErrorWithStatus(401, undefined, config);
    });

  it("attaches the registered token to non-auth requests", async () => {
    registerAccessTokenGetter(() => "store-token");
    const adapter = okAdapter();
    const instance = makeInstance(adapter);

    await instance.get("/project-1/entities");

    expect(adapter.mock.calls[0][0].headers.Authorization).toBe("Bearer store-token");
  });

  it("sends no Authorization header when there is no token", async () => {
    const adapter = okAdapter();
    const instance = makeInstance(adapter);

    await instance.get("/project-1/entities");

    expect(adapter.mock.calls[0][0].headers.Authorization).toBeUndefined();
  });

  it("leaves an explicit Authorization header untouched", async () => {
    registerAccessTokenGetter(() => "store-token");
    const adapter = okAdapter();
    const instance = makeInstance(adapter);

    await instance.get("/project-1/entities", {
      headers: { Authorization: "Bearer explicit" },
    });

    expect(adapter.mock.calls[0][0].headers.Authorization).toBe("Bearer explicit");
  });

  it("attaches the token to authed /auth/ routes (change-password et al)", async () => {
    registerAccessTokenGetter(() => "store-token");
    const adapter = okAdapter();
    const instance = makeInstance(adapter);

    await instance.post("/project-1/auth/change-password", {});

    expect(adapter.mock.calls[0][0].headers.Authorization).toBe("Bearer store-token");
  });

  it("parks non-auth requests on the armed gate while /auth/ requests fly (deadlock guard)", async () => {
    armAuthGate();
    syncAuthGate({ accessToken: null, initialized: false });
    const adapter = okAdapter();
    const instance = makeInstance(adapter);

    const parked = instance.get("/project-1/entities");
    await new Promise((r) => setTimeout(r, 0));
    expect(adapter).not.toHaveBeenCalled();

    await instance.post("/project-1/auth/request-new-access-token", {});
    expect(adapter).toHaveBeenCalledTimes(1);

    syncAuthGate({ accessToken: "arrived-token", initialized: true });
    await parked;
    expect(adapter).toHaveBeenCalledTimes(2);
    // The parked request carries the token that ARRIVED, not the one it started with.
    expect(adapter.mock.calls[1][0].headers.Authorization).toBe("Bearer arrived-token");
  });

  it("does not park an /auth/ request on an armed gate, and still attaches the token (change-password during boot)", async () => {
    armAuthGate();
    syncAuthGate({ accessToken: null, initialized: false });
    registerAccessTokenGetter(() => "store-token");
    const adapter = okAdapter();
    const instance = makeInstance(adapter);

    await instance.post("/project-1/auth/change-password", {});

    expect(adapter).toHaveBeenCalledTimes(1);
    expect(adapter.mock.calls[0][0].headers.Authorization).toBe("Bearer store-token");
  });

  it("refreshes once and retries with the new token on 401", async () => {
    let token = "stale";
    registerAccessTokenGetter(() => token);
    const refresher = vi.fn(async () => {
      token = "fresh";
      return "fresh" as string | undefined;
    });
    registerTokenRefresher(refresher);
    const adapter = refreshableAdapter();
    const instance = makeInstance(adapter);

    const response = await instance.get("/project-1/entities");

    expect(response.data).toEqual({ ok: true });
    expect(refresher).toHaveBeenCalledTimes(1);
    expect(adapter.mock.calls[1][0].headers.Authorization).toBe("Bearer fresh");
  });

  it("shares one refresh across concurrent 401s on different instances (single-flight)", async () => {
    registerAccessTokenGetter(() => "stale");
    let resolveRefresh!: (t: string | undefined) => void;
    const refresher = vi.fn(
      () => new Promise<string | undefined>((r) => (resolveRefresh = r)),
    );
    registerTokenRefresher(refresher);
    const instanceA = makeInstance(refreshableAdapter());
    const instanceB = makeInstance(refreshableAdapter());

    const p1 = instanceA.get("/project-1/entities");
    const p2 = instanceB.get("/project-1/comments");
    await new Promise((r) => setTimeout(r, 0));
    expect(refresher).toHaveBeenCalledTimes(1);

    resolveRefresh("fresh");
    const [r1, r2] = await Promise.all([p1, p2]);
    expect(r1.data).toEqual({ ok: true });
    expect(r2.data).toEqual({ ok: true });
  });

  it("does not refresh or retry a 401 on a request that carried its own Authorization header", async () => {
    // Upstream's push reconciliation sends a NON-active account's token explicitly over the
    // public instance. Retrying it with a refreshed token would re-send it as the ACTIVE
    // account — binding the device to the wrong user.
    registerAccessTokenGetter(() => "active-token");
    const refresher = vi.fn(async () => "fresh-active-token" as string | undefined);
    registerTokenRefresher(refresher);
    const adapter = refreshableAdapter();
    const instance = makeInstance(adapter);

    await expect(
      instance.post("/project-1/push-notifications/devices", {}, {
        headers: { Authorization: "Bearer other-account-token" },
      }),
    ).rejects.toMatchObject({ response: { status: 401 } });

    expect(refresher).not.toHaveBeenCalled();
    expect(adapter).toHaveBeenCalledTimes(1);
  });

  it("rejects with the original 401 when the refresh yields no token", async () => {
    registerTokenRefresher(async () => undefined);
    const instance = makeInstance(refreshableAdapter());

    await expect(instance.get("/project-1/entities")).rejects.toMatchObject({
      response: { status: 401 },
    });
  });

  it("is transparent on 401 when no refresher is registered (does not consume the sent flag)", async () => {
    const adapter = refreshableAdapter();
    const instance = makeInstance(adapter);

    await expect(instance.get("/project-1/entities")).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(adapter).toHaveBeenCalledTimes(1);
    expect((adapter.mock.calls[0][0] as { sent?: boolean }).sent).toBeUndefined();
  });

  it("passes /auth/ 401s through even with a refresher registered (failed sign-in)", async () => {
    const refresher = vi.fn(async () => "fresh" as string | undefined);
    registerTokenRefresher(refresher);
    const instance = makeInstance(refreshableAdapter());

    await expect(instance.post("/project-1/auth/sign-in", {})).rejects.toMatchObject({
      response: { status: 401 },
    });
    expect(refresher).not.toHaveBeenCalled();
  });

  it("is installed on both singleton instances", () => {
    // 2 request interceptors each: base-URL stamper (handlers[0], asserted above) + auth.
    for (const instance of [axiosPublic, axiosPrivate]) {
      const req = (instance.interceptors.request as unknown as { handlers: unknown[] }).handlers;
      const res = (instance.interceptors.response as unknown as { handlers: unknown[] }).handlers;
      expect(req.length).toBe(2);
      expect(res.length).toBe(1);
    }
  });
});
