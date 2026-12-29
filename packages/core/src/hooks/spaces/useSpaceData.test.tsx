import { describe, it, expect, afterEach } from "vitest";
import { act, waitFor } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks, makeSpaceDetailed } from "../../test-utils";
import useSpaceData from "./useSpaceData";

afterEach(() => {
  resetAxiosMocks();
});

// Any space with a resolved `id` (whether fetched or passed in directly via
// the `space` prop) triggers a breadcrumb GET on mount — so every render
// below needs that response queued via `beforeRender`, even when no main
// space-fetch call is expected.
function mockBreadcrumb(axiosPrivate: { mockResponse: (m: "get", d: unknown) => void }) {
  axiosPrivate.mockResponse("get", { breadcrumb: [], depth: 0 });
}

describe("useSpaceData", () => {
  it("resolves a space by spaceId and fetches its breadcrumb", async () => {
    const space = makeSpaceDetailed({ id: "space-1" });

    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ spaceId: "space-1" }),
      {
        beforeRender: ({ axiosPrivate }) => {
          axiosPrivate.mockResponse("get", space); // fetchSpace
          mockBreadcrumb(axiosPrivate); // fetchSpaceBreadcrumb
        },
      },
    );

    await waitFor(() => expect(result.current.space).toEqual(space));
    expect(result.current.loading).toBe(false);

    const [spaceCall, breadcrumbCall] = axiosPrivate.calls("get");
    expect(spaceCall.url).toBe("/test-project/spaces/space-1");
    expect(breadcrumbCall.url).toBe("/test-project/spaces/space-1/breadcrumb");
  });

  it("uses a directly-provided space prop without a main fetch", async () => {
    const space = makeSpaceDetailed({ id: "space-1" });

    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );

    expect(result.current.space).toEqual(space);
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));
    expect(axiosPrivate.calls("get")[0].url).toBe(
      "/test-project/spaces/space-1/breadcrumb",
    );
  });

  it("computes permission flags from the resolved space's memberPermissions", async () => {
    const space = makeSpaceDetailed({
      id: "space-1",
      memberPermissions: {
        isAdmin: true,
        isModerator: false,
        isMember: true,
        status: "active",
        canPost: true,
        canModerate: true,
        canRead: true,
      },
    });

    const { result } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );

    expect(result.current.isAdmin).toBe(true);
    expect(result.current.canModerate).toBe(true);
    expect(result.current.membershipStatus).toBe("active");
  });

  it("does not throw and leaves space unset when the fetch fails", async () => {
    // The effect re-runs once after the first failure (its deps include
    // `space`, which goes from undefined to null) before settling — so two
    // error responses must be queued, or the second call falls through to
    // the real, un-mocked axios method.
    const { result } = renderHookWithAxios(
      () => useSpaceData({ spaceId: "space-1" }),
      {
        beforeRender: ({ axiosPrivate }) => {
          axiosPrivate.mockError("get", 500, { message: "Internal error" });
          axiosPrivate.mockError("get", 500, { message: "Internal error" });
        },
      },
    );

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.space).toBeNull();
    expect(result.current.error).toBe("Failed to fetch space");
  });

  it("joins the space and optimistically updates membership/member count", async () => {
    const space = makeSpaceDetailed({ id: "space-1", membersCount: 5, memberPermissions: null });

    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    axiosPrivate.mockResponse("post", {
      message: "Joined",
      membership: { id: "membership-1", spaceId: "space-1", userId: "user-1", role: "member", status: "active", joinedAt: "2024-01-01T00:00:00.000Z" },
    });

    await act(async () => {
      await result.current.joinSpace();
    });

    expect(result.current.space?.membersCount).toBe(6);
    expect(result.current.isMember).toBe(true);

    const [call] = axiosPrivate.calls("post");
    expect(call.url).toBe("/test-project/spaces/space-1/join");
  });

  it("leaves the space and clears membership/decrements member count", async () => {
    const space = makeSpaceDetailed({
      id: "space-1",
      membersCount: 5,
      memberPermissions: {
        isAdmin: false,
        isModerator: false,
        isMember: true,
        status: "active",
        canPost: true,
        canModerate: false,
        canRead: true,
      },
    });

    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    axiosPrivate.mockResponse("delete", { message: "Left" });

    await act(async () => {
      await result.current.leaveSpace();
    });

    expect(result.current.space?.membersCount).toBe(4);
    expect(result.current.isMember).toBe(false);

    const [call] = axiosPrivate.calls("delete");
    expect(call.url).toBe("/test-project/spaces/space-1/leave");
  });

  // ── membership from membership/me (SYNCING.md #13) ───────────────────────
  // The Agora server's single-space answer has no `memberPermissions` field at all.
  function withoutPermissions(overrides: Record<string, unknown> = {}) {
    const { memberPermissions: _omit, ...rest } = makeSpaceDetailed({ id: "space-1", ...overrides });
    return rest as unknown as ReturnType<typeof makeSpaceDetailed>;
  }
  // Several effects GET at once here, so answer by URL rather than by queue order.
  function routeGets(handle: { instance: { get: unknown } }, impl: (url: string) => Promise<unknown>) {
    (handle.instance.get as { mockImplementation: (f: typeof impl) => void }).mockImplementation(impl);
  }
  const membership = (over: Record<string, unknown> = {}) => ({
    isMember: true,
    role: "member",
    status: "active",
    joinedAt: "2024-01-01T00:00:00.000Z",
    permissions: { canPost: true, canModerate: false, canRead: true, isAdmin: false, isModerator: false },
    ...over,
  });

  it("asks membership/me when the space arrives without memberPermissions", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ spaceId: "space-1" }),
      {
        beforeRender: ({ axiosPrivate }) => {
          axiosPrivate.mockResponse("get", withoutPermissions()); // fetchSpace
          // The breadcrumb and membership effects both follow the space; route by URL.
          routeGets(axiosPrivate, async (url: string) =>
            url.endsWith("/membership/me")
              ? { data: membership({ role: "admin", permissions: { canPost: true, canModerate: true, canRead: true, isAdmin: true, isModerator: false } }) }
              : { data: { breadcrumb: [], depth: 0 } },
          );
        },
      },
    );

    await waitFor(() => expect(result.current.isAdmin).toBe(true));
    expect(result.current.isMember).toBe(true);
    expect(result.current.membershipStatus).toBe("active");
    expect(result.current.membershipLoading).toBe(false);
    const urls = axiosPrivate.calls("get").map((c) => c.url);
    expect(urls.filter((u) => u === "/test-project/spaces/space-1/membership/me")).toHaveLength(1);
  });

  it("reports a pending and a declined request, and no row as not a member", async () => {
    for (const [status, flag] of [["pending", "isPending"], ["rejected", "isRejected"], [null, null]] as const) {
      // Built once: a new object per render would count as a changed `space` prop.
      const space = withoutPermissions({ postingPermission: "members" });
      const { result } = renderHookWithAxios(
        () => useSpaceData({ space }),
        {
          beforeRender: ({ axiosPrivate }) => {
            routeGets(axiosPrivate, async (url: string) =>
              url.endsWith("/membership/me")
                ? { data: membership({ isMember: false, status, role: status ? "member" : null, permissions: { canPost: false, canModerate: false, canRead: true, isAdmin: false, isModerator: false } }) }
                : { data: { breadcrumb: [], depth: 0 } },
            );
          },
        },
      );
      expect(result.current.membershipLoading).toBe(true);
      await waitFor(() => expect(result.current.membershipLoading).toBe(false));
      expect(result.current.isMember).toBe(false);
      expect(result.current.canPost).toBe(false);
      expect(result.current.membershipStatus).toBe(status);
      if (flag) expect(result.current[flag]).toBe(true);
      resetAxiosMocks();
    }
  });

  it("makes no membership request when the server sent memberPermissions", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space: makeSpaceDetailed({ id: "space-1", memberPermissions: null }) }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));
    expect(result.current.membershipLoading).toBe(false);
    expect(axiosPrivate.calls("get")[0].url).toBe("/test-project/spaces/space-1/breadcrumb");
  });

  it("asks a failing space once, and reports the HTTP status", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ spaceId: "space-1" }),
      { beforeRender: ({ axiosPrivate }) => axiosPrivate.mockError("get", 404, { message: "Not found" }) },
    );
    await waitFor(() => expect(result.current.error).toBe("Failed to fetch space"));
    expect(result.current.errorStatus).toBe(404);
    expect(result.current.space).toBeNull();
    expect(axiosPrivate.calls("get")).toHaveLength(1);
  });

  it("does not count a pending request as a member, and rejects when a join fails", async () => {
    const space = makeSpaceDetailed({ id: "space-1", membersCount: 5, memberPermissions: null });
    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    axiosPrivate.mockResponse("post", {
      message: "ok",
      membership: { id: "m-1", spaceId: "space-1", userId: "user-1", role: "member", status: "pending", joinedAt: "2024-01-01T00:00:00.000Z" },
    });
    await act(async () => {
      await result.current.joinSpace();
    });
    expect(result.current.space?.membersCount).toBe(5);
    expect(result.current.isPending).toBe(true);
    expect(result.current.isMember).toBe(false);

    // Taking the request back does not lower the count either.
    axiosPrivate.mockResponse("delete", { message: "left" });
    await act(async () => {
      await result.current.leaveSpace();
    });
    expect(result.current.space?.membersCount).toBe(5);
    expect(result.current.isPending).toBe(false);

    axiosPrivate.mockError("post", 403, { message: "No" });
    let thrown: unknown;
    await act(async () => {
      await result.current.joinSpace().catch((e) => {
        thrown = e;
      });
    });
    expect(thrown).toBeTruthy();
    expect(result.current.error).toBe("Failed to join space");
    expect(result.current.errorStatus).toBe(403);
  });

  it("rejects when a leave fails, and keeps the membership and the count", async () => {
    const space = makeSpaceDetailed({
      id: "space-1",
      membersCount: 5,
      memberPermissions: {
        isAdmin: false, isModerator: false, isMember: true, status: "active",
        canPost: true, canModerate: false, canRead: true,
      },
    });
    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    axiosPrivate.mockError("delete", 500, { message: "Boom" });
    let thrown: unknown;
    await act(async () => {
      await result.current.leaveSpace().catch((e) => {
        thrown = e;
      });
    });
    expect(thrown).toBeTruthy();
    expect(result.current.error).toBe("Failed to leave space");
    expect(result.current.errorStatus).toBe(500);
    expect(result.current.isMember).toBe(true);
    expect(result.current.space?.membersCount).toBe(5);
  });

  it("reports a failed membership check and stops waiting on it; a 401 is just 'not a member'", async () => {
    for (const [status, error] of [[500, "Failed to check space membership"], [401, null]] as const) {
      const space = withoutPermissions();
      const { result } = renderHookWithAxios(
        () => useSpaceData({ space }),
        {
          beforeRender: ({ axiosPrivate }) => {
            routeGets(axiosPrivate, async (url: string) => {
              if (url.endsWith("/membership/me")) throw { response: { status } };
              return { data: { breadcrumb: [], depth: 0 } };
            });
          },
        },
      );
      await waitFor(() => expect(result.current.membershipLoading).toBe(false));
      expect(result.current.isMember).toBe(false);
      expect(result.current.error).toBe(error);
      expect(result.current.errorStatus).toBe(error ? status : null);
      resetAxiosMocks();
    }
  });

  it("refresh asks again for a space that failed to load", async () => {
    let fail = true;
    const { result } = renderHookWithAxios(
      () => useSpaceData({ spaceId: "space-1" }),
      {
        beforeRender: ({ axiosPrivate }) => {
          routeGets(axiosPrivate, async (url: string) => {
            if (url.endsWith("/membership/me")) return { data: membership() };
            if (url.endsWith("/breadcrumb")) return { data: { breadcrumb: [], depth: 0 } };
            if (fail) throw { response: { status: 503 } };
            return { data: withoutPermissions() };
          });
        },
      },
    );
    await waitFor(() => expect(result.current.errorStatus).toBe(503));
    expect(result.current.space).toBeNull();

    fail = false;
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.space?.id).toBe("space-1");
    expect(result.current.error).toBeNull();
    expect(result.current.errorStatus).toBeNull();
    expect(result.current.isMember).toBe(true);
  });

  it("refresh reads the space and the membership again", async () => {
    let members = 5;
    let status: string | null = null;
    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ spaceId: "space-1" }),
      {
        beforeRender: ({ axiosPrivate }) => {
          routeGets(axiosPrivate, async (url: string) => {
            if (url.endsWith("/membership/me"))
              return { data: membership({ isMember: status === "active", status, role: status ? "member" : null }) };
            if (url.endsWith("/breadcrumb")) return { data: { breadcrumb: [], depth: 0 } };
            return { data: withoutPermissions({ membersCount: members }) };
          });
        },
      },
    );
    await waitFor(() => expect(result.current.membershipLoading).toBe(false));
    await waitFor(() => expect(result.current.space?.membersCount).toBe(5));
    expect(result.current.isMember).toBe(false);

    // Someone approved the request meanwhile.
    members = 6;
    status = "active";
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.space?.membersCount).toBe(6);
    expect(result.current.isMember).toBe(true);
    expect(axiosPrivate.calls("get").length).toBeGreaterThan(0);
  });

  it("updates the space via updateSpace", async () => {
    const space = makeSpaceDetailed({ id: "space-1", name: "Old" });

    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    const updated = { ...space, name: "New" };
    axiosPrivate.mockResponse("patch", updated);

    let returned;
    await act(async () => {
      returned = await result.current.updateSpace({ update: { name: "New" } });
    });

    expect(returned).toEqual(updated);
    expect(result.current.space?.name).toBe("New");
  });

  it("deletes the space via deleteSpace and clears local state", async () => {
    const space = makeSpaceDetailed({ id: "space-1" });

    const { result, axiosPrivate } = renderHookWithAxios(
      () => useSpaceData({ space }),
      { beforeRender: ({ axiosPrivate }) => mockBreadcrumb(axiosPrivate) },
    );
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    axiosPrivate.mockResponse("delete", {
      message: "Space deleted successfully.",
    });

    await act(async () => {
      await result.current.deleteSpace();
    });

    expect(result.current.space).toBeUndefined();
  });
});
