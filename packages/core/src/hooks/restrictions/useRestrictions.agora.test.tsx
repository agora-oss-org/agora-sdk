// New in the Agora fork — no upstream counterpart.
// Agora-only tests: useRestrictions and useUser's isLocked / restriction (divergence #16).
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";

import {
  renderHookWithAxios,
  resetAxiosMocks,
  makeAuthUser,
  type AxiosMockHandle,
} from "../../test-utils";
import useRestrictions from "./useRestrictions";
import useUser from "../user/useUser";
import { SuspendedError } from "../../errors/SuspendedError";
import {
  noteSuspendedError,
  resetRestrictionState,
} from "../../helpers/restrictionState";
import type { Restriction } from "../../interfaces/models/Restriction";

afterEach(() => {
  vi.useRealTimers();
  resetAxiosMocks();
  resetRestrictionState();
});

const restriction = (overrides: Partial<Restriction> = {}): Restriction => ({
  id: "r-1",
  kind: "suspended",
  category: "spam",
  message: "Too many links.",
  startedAt: "2026-12-30T19:00:00.000Z",
  until: null,
  appeal: { canAppeal: true, nextAppealAt: null, closed: false, latest: null },
  ...overrides,
});

const appealMade = {
  id: "a-1",
  status: "open",
  statement: "It was not me.",
  createdAt: "2026-12-30T20:00:00.000Z",
  decidedAt: null,
  decisionMessage: null,
};

function render(first: (axiosPrivate: AxiosMockHandle) => void, user = makeAuthUser({ id: "user-1" })) {
  return renderHookWithAxios(() => ({ r: useRestrictions(), u: useUser() }), {
    projectId: "p",
    user,
    beforeRender: ({ axiosPrivate }) => first(axiosPrivate),
  });
}

describe("useRestrictions (Agora)", () => {
  it("reads none", async () => {
    const { result, axiosPrivate } = render((a) => a.mockResponse("get", { restrictions: [] }));

    await waitFor(() => expect(result.current.r.supported).toBe(true));

    expect(axiosPrivate.calls("get")[0].url).toBe("/p/restrictions/me");
    expect(result.current.r.restrictions).toEqual([]);
    expect(result.current.r.active).toBeNull();
    expect(result.current.r.error).toBeNull();
    expect(result.current.u.isLocked).toBe(false);
    expect(result.current.u.restriction).toBeNull();
  });

  it("reads one, and useUser is locked only for a locked one", async () => {
    const suspended = render((a) => a.mockResponse("get", { restrictions: [restriction()] }));
    await waitFor(() => expect(suspended.result.current.r.active?.id).toBe("r-1"));
    expect(suspended.result.current.u.isLocked).toBe(false);
    expect(suspended.result.current.u.restriction?.kind).toBe("suspended");
    suspended.unmount();
    resetRestrictionState();
    resetAxiosMocks();

    const locked = render((a) =>
      a.mockResponse("get", { restrictions: [restriction({ kind: "locked" })] }),
    );
    await waitFor(() => expect(locked.result.current.r.active?.kind).toBe("locked"));
    expect(locked.result.current.u.isLocked).toBe(true);
    expect(locked.result.current.u.restriction?.id).toBe("r-1");
  });

  it("reads values newer than this SDK as locked / other", async () => {
    const { result } = render((a) =>
      a.mockResponse("get", {
        restrictions: [{ ...restriction(), kind: "frozen", category: "novel" }],
      }),
    );

    await waitFor(() => expect(result.current.r.active).not.toBeNull());

    expect(result.current.r.active).toMatchObject({ kind: "locked", category: "other" });
  });

  it("reports a server without the route as unsupported, and derives from suspensions", async () => {
    const user = makeAuthUser({
      id: "user-1",
      suspensions: [
        { reason: "Spam.", startDate: "2020-01-01T00:00:00.000Z", endDate: null },
        { reason: "Old.", startDate: "2020-01-01T00:00:00.000Z", endDate: "2020-02-01T00:00:00.000Z" },
      ],
    });
    const { result } = render((a) => a.mockError("get", 404, { error: "Not found" }), user);

    await waitFor(() => expect(result.current.r.supported).toBe(false));

    expect(result.current.r.error).toBeNull();
    expect(result.current.r.restrictions).toEqual([
      {
        id: null,
        kind: "suspended",
        category: "other",
        message: "Spam.",
        startedAt: "2020-01-01T00:00:00.000Z",
        until: null,
        appeal: { canAppeal: false, nextAppealAt: null, closed: false, latest: null },
      },
    ]);
    expect(result.current.u.isSuspended).toBe(true);
    expect(result.current.u.isLocked).toBe(false);
  });

  it("reports a failed read as an error, not as unsupported", async () => {
    const { result } = render((a) =>
      a.mockError("get", 503, { code: "suspension/index-unavailable" }),
    );

    await waitFor(() => expect(result.current.r.error).not.toBeNull());

    expect(result.current.r.supported).toBeNull();
    expect(result.current.r.restrictions).toEqual([]);
  });

  it("reads again after a SuspendedError", async () => {
    const { result, axiosPrivate } = render((a) => a.mockResponse("get", { restrictions: [] }));
    await waitFor(() => expect(result.current.r.supported).toBe(true));

    axiosPrivate.mockResponse("get", { restrictions: [restriction({ kind: "locked" })] });
    await act(async () => {
      noteSuspendedError(
        new SuspendedError({
          reason: null,
          endDate: null,
          restriction: { id: "r-1", kind: "locked", category: "spam" },
        }),
      );
    });

    await waitFor(() => expect(result.current.r.active?.kind).toBe("locked"));
    expect(axiosPrivate.calls("get")).toHaveLength(2);
    expect(result.current.u.isLocked).toBe(true);
  });

  it("appeal() posts the statement, shows the appeal and reads again", async () => {
    const { result, axiosPrivate } = render((a) =>
      a.mockResponse("get", { restrictions: [restriction()] }),
    );
    await waitFor(() => expect(result.current.r.active?.appeal.canAppeal).toBe(true));

    axiosPrivate.mockResponse("post", appealMade, 201);
    const afterAppeal = restriction({
      appeal: { canAppeal: false, nextAppealAt: null, closed: false, latest: appealMade as never },
    });
    axiosPrivate.mockResponse("get", { restrictions: [afterAppeal] });

    let returned: unknown;
    await act(async () => {
      returned = await result.current.r.appeal("r-1", "It was not me.");
    });

    expect(returned).toEqual(appealMade);
    const [post] = axiosPrivate.calls("post");
    expect(post.url).toBe("/p/restrictions/r-1/appeals");
    expect(post.body).toEqual({ statement: "It was not me." });
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(2));
    expect(result.current.r.active?.appeal).toMatchObject({ canAppeal: false, latest: appealMade });
  });

  it("appeal() rejects on a 409 and reads again", async () => {
    const { result, axiosPrivate } = render((a) =>
      a.mockResponse("get", { restrictions: [restriction()] }),
    );
    await waitFor(() => expect(result.current.r.active).not.toBeNull());

    axiosPrivate.mockError("post", 409, { code: "security/appeal-not-allowed" });
    axiosPrivate.mockResponse("get", {
      restrictions: [
        restriction({ appeal: { canAppeal: false, nextAppealAt: null, closed: true, latest: null } }),
      ],
    });

    let error: any;
    await act(async () => {
      await result.current.r.appeal("r-1", "Again.").catch((err) => {
        error = err;
      });
    });

    expect(error?.response?.status).toBe(409);
    expect(error?.response?.data?.code).toBe("security/appeal-not-allowed");
    await waitFor(() => expect(result.current.r.active?.appeal.closed).toBe(true));
  });

  it("drops a restriction when its `until` passes, and reads again", async () => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    vi.setSystemTime(new Date("2026-12-30T00:00:00.000Z"));
    const { result, axiosPrivate } = render((a) =>
      a.mockResponse("get", {
        restrictions: [restriction({ until: "2026-12-30T00:01:00.000Z" })],
      }),
    );
    await waitFor(() => expect(result.current.r.active?.id).toBe("r-1"));

    axiosPrivate.mockResponse("get", { restrictions: [] });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(61_000);
    });

    expect(result.current.r.active).toBeNull();
    expect(result.current.r.restrictions).toEqual([]);
    expect(axiosPrivate.calls("get")).toHaveLength(2);
  });

  it("does not read while signed out", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(() => useRestrictions(), {
      projectId: "p",
    });
    await act(async () => {
      await Promise.resolve();
    });

    expect(axiosPrivate.calls("get")).toHaveLength(0);
    expect(result.current.supported).toBeNull();
    expect(result.current.restrictions).toEqual([]);
  });
});
