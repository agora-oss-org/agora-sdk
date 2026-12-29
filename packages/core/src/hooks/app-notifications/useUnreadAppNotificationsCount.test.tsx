import { describe, it, expect, beforeEach, afterEach } from "vitest";
import { act, cleanup, waitFor } from "@testing-library/react";

import {
  renderHookWithStore,
  stubFetchMock,
  unstubFetchMock,
  jsonResponse,
  makeAuthUser,
  type FetchMockHandle,
} from "../../test-utils";
import { setUser } from "../../store/slices/authSlice";
import useUnreadAppNotificationsCount from "./useUnreadAppNotificationsCount";

let fetchHandle: FetchMockHandle;
let count = 3;

const urlOf = (args: unknown[]) => {
  const req = args[0] as Request | string;
  return typeof req === "string" ? req : req.url;
};

beforeEach(() => {
  count = 3;
  fetchHandle = stubFetchMock(async (...args: unknown[]) =>
    urlOf(args).includes("/app-notifications/count")
      ? jsonResponse(count)
      : jsonResponse({}, 404)
  );
});

afterEach(() => {
  cleanup();
  unstubFetchMock();
});

describe("useUnreadAppNotificationsCount", () => {
  it("fetches the count, and only the count, once a user is present", async () => {
    const { result, store } = renderHookWithStore(() => useUnreadAppNotificationsCount(), {
      projectId: "test-project",
    });
    expect(fetchHandle.fetchMock).not.toHaveBeenCalled();

    act(() => store.dispatch(setUser(makeAuthUser())));
    await waitFor(() => expect(result.current.unreadCount).toBe(3));

    const urls = fetchHandle.fetchMock.mock.calls.map((c: unknown[]) => urlOf(c));
    expect(urls.every((u: string) => u.includes("/app-notifications/count"))).toBe(true);
  });

  it("refresh asks again", async () => {
    const { result, store } = renderHookWithStore(() => useUnreadAppNotificationsCount(), {
      projectId: "test-project",
    });
    act(() => store.dispatch(setUser(makeAuthUser())));
    await waitFor(() => expect(result.current.unreadCount).toBe(3));

    count = 5;
    await act(async () => {
      await result.current.refresh();
    });
    expect(result.current.unreadCount).toBe(5);
  });
});
