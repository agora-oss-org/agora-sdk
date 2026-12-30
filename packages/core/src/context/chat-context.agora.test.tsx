// Agora-only behavior of ChatProvider (SYNCING.md #9). Kept apart from
// chat-context.test.tsx, which is upstream's file.
import { describe, it, expect, afterEach, beforeEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import {
  setApiBaseUrl,
  registerTokenRefresher,
  __resetAuthTransportForTests,
} from "../config/runtime";
import {
  resetAxiosMocks,
  makeChatMessage,
  makeConversationPreview,
} from "../test-utils";
import { makeProvidersWrapper, createFakeSocket, type FakeSocket } from "./testHelpers";
import {
  selectConversationList,
  setConversationList,
  setUnreadSummary,
} from "../store/slices/chatSlice";
import { setTokens } from "../store/slices/authSlice";
import { SuspendedError } from "../errors/SuspendedError";
import {
  noteSuspendedError,
  resetRestrictionState,
  setFetchedRestrictions,
  subscribeRestrictionsStale,
} from "../helpers/restrictionState";
import { registerAccessTokenGetter } from "../config/runtime";

const fakeSocket: FakeSocket & { active?: boolean } = createFakeSocket();

vi.mock("socket.io-client", () => ({
  io: vi.fn(() => fakeSocket),
}));

import { io } from "socket.io-client";
import { ChatProvider, useChatConnection } from "./chat-context";

beforeEach(() => {
  setApiBaseUrl("https://api.example.test/v7");
  fakeSocket.active = false; // a refused handshake: socket.io has stopped trying
});

afterEach(() => {
  setApiBaseUrl("http://localhost:4000/v7");
  __resetAuthTransportForTests();
  resetRestrictionState();
  resetAxiosMocks();
  vi.mocked(io).mockClear();
  fakeSocket.connect.mockClear();
  fakeSocket.disconnect.mockClear();
  fakeSocket.removeAllListeners();
  fakeSocket.connected = false;
  fakeSocket.auth = {};
});

function renderChat() {
  const { Wrapper, store, axiosPrivate } = makeProvidersWrapper({
    accessToken: "token-1",
    beforeRender: ({ axiosPrivate }) =>
      axiosPrivate.mockResponse("get", { totalUnread: 0, unreadConversationCount: 0 }),
  });
  const rendered = renderHook(() => useChatConnection(), {
    wrapper: ({ children }) => (
      <Wrapper>
        <ChatProvider>{children}</ChatProvider>
      </Wrapper>
    ),
  });
  return { ...rendered, store, axiosPrivate };
}

const refuse = async (message = "unauthorized") => {
  await act(async () => {
    fakeSocket.trigger("connect_error", new Error(message));
  });
};

describe("ChatProvider — a refused handshake", () => {
  it("refreshes the token once, sets it on the socket and connects again", async () => {
    const refresher = vi.fn(async () => "token-2");
    registerTokenRefresher(refresher);
    const { result, axiosPrivate } = renderChat();
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    await refuse();

    expect(refresher).toHaveBeenCalledTimes(1);
    expect(fakeSocket.auth).toEqual({ token: "token-2" });
    expect(fakeSocket.connect).toHaveBeenCalledTimes(1);
    expect(result.current.connectionError).toBeNull();
  });

  it("connects once when the refresher also puts the new token in the store", async () => {
    const { result, store, axiosPrivate } = renderChat();
    registerTokenRefresher(async () => {
      store.dispatch(setTokens({ accessToken: "token-2", refreshToken: null }));
      return "token-2";
    });
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    await refuse();

    expect(fakeSocket.auth).toEqual({ token: "token-2" });
    expect(fakeSocket.connect).toHaveBeenCalledTimes(1);
    expect(result.current.connectionError).toBeNull();
  });

  it("reports the server's reason when the refresh gives no token, and does not connect", async () => {
    registerTokenRefresher(async () => undefined);
    const { result, axiosPrivate } = renderChat();
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));

    await refuse("suspended");

    expect(result.current.connectionError).toBe("suspended");
    expect(fakeSocket.connect).not.toHaveBeenCalled();
  });

  it("reports it when the refresher throws, or there is none", async () => {
    registerTokenRefresher(async () => {
      throw new Error("offline");
    });
    const first = renderChat();
    await refuse();
    expect(first.result.current.connectionError).toBe("unauthorized");
    first.unmount();

    __resetAuthTransportForTests();
    const second = renderChat();
    await refuse();
    expect(second.result.current.connectionError).toBe("unauthorized");
  });

  it("does not refresh a second time when the new token is refused too", async () => {
    const refresher = vi.fn(async () => "token-2");
    registerTokenRefresher(refresher);
    const { result } = renderChat();

    await refuse();
    await refuse();

    expect(refresher).toHaveBeenCalledTimes(1);
    expect(fakeSocket.connect).toHaveBeenCalledTimes(1);
    expect(result.current.connectionError).toBe("unauthorized");
  });

  it("leaves a network failure to socket.io's own reconnect", async () => {
    const refresher = vi.fn(async () => "token-2");
    registerTokenRefresher(refresher);
    const { result } = renderChat();

    fakeSocket.active = true;
    await refuse("xhr poll error");

    expect(refresher).not.toHaveBeenCalled();
    expect(fakeSocket.connect).not.toHaveBeenCalled();
    expect(result.current.connectionError).toBeNull();
  });

  it("reconnect() clears the error, connects, and allows one more refresh", async () => {
    let next: string | undefined;
    const refresher = vi.fn(async () => next);
    registerTokenRefresher(refresher);
    const { result } = renderChat();

    await refuse();
    expect(result.current.connectionError).toBe("unauthorized");

    act(() => result.current.reconnect());
    expect(result.current.connectionError).toBeNull();
    expect(fakeSocket.connect).toHaveBeenCalledTimes(1);

    // The fake's connect() marks it connected; the server refuses again.
    fakeSocket.connected = false;
    next = "token-3";
    await refuse();
    expect(refresher).toHaveBeenCalledTimes(2);
    expect(fakeSocket.auth).toEqual({ token: "token-3" });
  });

  it("a successful connect clears the error and reports connected", async () => {
    registerTokenRefresher(async () => undefined);
    const { result } = renderChat();

    await refuse();
    expect(result.current.connectionError).toBe("unauthorized");

    act(() => fakeSocket.trigger("connect"));
    expect(result.current.connectionError).toBeNull();
    expect(result.current.connected).toBe(true);
  });
});

describe("ChatProvider — inbox upkeep", () => {
  it("conversation:created refetches the unread summary", async () => {
    const { store, axiosPrivate } = renderChat();
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));
    axiosPrivate.mockResponse("get", { totalUnread: 4, unreadConversationCount: 1 });

    act(() => {
      fakeSocket.trigger("conversation:created", makeConversationPreview({ id: "c-new", unreadCount: 4 }));
    });

    await waitFor(
      () => expect(store.getState().replyke.chat.totalUnreadCount).toBe(4),
      { timeout: 2000 },
    );
    expect(axiosPrivate.calls("get")[1].url).toBe("/test-project/chat/conversations/unread-count");
  });

  it("message:deleted blanks the inbox row's lastMessage, loaded messages or not", async () => {
    const { store, axiosPrivate } = renderChat();
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(1));
    act(() => {
      store.dispatch(
        setConversationList([
          makeConversationPreview({
            id: "c1",
            lastMessage: makeChatMessage({ id: "m1", conversationId: "c1", content: "secret" }),
          }),
          makeConversationPreview({
            id: "c2",
            lastMessage: makeChatMessage({ id: "m2", conversationId: "c2", content: "kept" }),
          }),
        ]),
      );
    });

    act(() => {
      fakeSocket.trigger("message:deleted", {
        messageId: "m1",
        conversationId: "c1",
        userDeletedAt: "2024-01-02T00:00:00.000Z",
      });
    });

    const list = selectConversationList(store.getState());
    const c1 = list.find((c) => c.id === "c1")!;
    expect(c1.lastMessage?.content).toBeNull();
    expect(c1.lastMessage?.userDeletedAt).toBe("2024-01-02T00:00:00.000Z");
    expect(list.find((c) => c.id === "c2")!.lastMessage?.content).toBe("kept");
  });
});

describe("ChatProvider — a hidden or edited message, wherever its words are held", () => {
  const quoted = () => makeChatMessage({ id: "m1", conversationId: "c1", content: "secret" });

  async function renderWithInbox(lastMessage = quoted()) {
    const rendered = renderChat();
    await waitFor(() => expect(rendered.axiosPrivate.calls("get")).toHaveLength(1));
    act(() => {
      rendered.store.dispatch(
        setConversationList([makeConversationPreview({ id: "c1", lastMessage })]),
      );
    });
    return rendered;
  }
  const row = (store: ReturnType<typeof renderChat>["store"]) =>
    selectConversationList(store.getState()).find((c) => c.id === "c1")!;

  it("message:removed blanks the inbox row at once, then takes the server's row", async () => {
    const { store, axiosPrivate } = await renderWithInbox();
    const previous = makeChatMessage({ id: "m0", conversationId: "c1", content: "before" });
    let answer!: (value: unknown) => void;
    (axiosPrivate.instance.get as ReturnType<typeof vi.fn>).mockImplementationOnce(
      () => new Promise((resolve) => (answer = resolve)),
    );

    act(() => {
      fakeSocket.trigger("message:removed", { messageId: "m1", conversationId: "c1" });
    });

    expect(row(store).lastMessage?.content).toBeNull();
    expect(row(store).lastMessage?.moderationStatus).toBe("removed");

    await act(async () => {
      answer({ data: makeConversationPreview({ id: "c1", lastMessage: previous }) });
    });
    expect(row(store).lastMessage?.id).toBe("m0");
    expect(axiosPrivate.calls("get")[1].url).toBe("/test-project/chat/conversations/c1/preview");
  });

  it("ignores a hide event for a message nothing here shows", async () => {
    const { store, axiosPrivate } = await renderWithInbox();

    act(() => {
      fakeSocket.trigger("message:removed", { messageId: "other", conversationId: "c1" });
      fakeSocket.trigger("message:deleted", {
        messageId: "other-2",
        conversationId: "c1",
        userDeletedAt: "2024-01-02T00:00:00.000Z",
      });
    });

    expect(row(store).lastMessage?.content).toBe("secret");
    expect(axiosPrivate.calls("get")).toHaveLength(1);
  });

  it("blanks the copy a quote or a reply holds, in loaded messages and in the inbox row", async () => {
    const quoting = makeChatMessage({
      id: "m2", conversationId: "c1", content: "look", quotedMessageId: "m1", quotedMessage: quoted(),
    });
    const reply = makeChatMessage({
      id: "m3", conversationId: "c1", content: "re", parentMessageId: "m1", parentMessage: quoted(),
    });
    const { store } = await renderWithInbox(quoting);
    act(() => {
      fakeSocket.trigger("message:created", quoting);
      fakeSocket.trigger("message:created", reply);
    });

    act(() => {
      fakeSocket.trigger("message:deleted", {
        messageId: "m1",
        conversationId: "c1",
        userDeletedAt: "2024-01-02T00:00:00.000Z",
      });
    });

    const loaded = store.getState().replyke.chat.messages["c1"].items;
    const m2 = loaded.find((m) => m.id === "m2")!;
    const m3 = loaded.find((m) => m.id === "m3")!;
    expect(m2.content).toBe("look");
    expect(m2.quotedMessage?.content).toBeNull();
    expect(m2.quotedMessage?.userDeletedAt).toBe("2024-01-02T00:00:00.000Z");
    expect(m3.parentMessage?.content).toBeNull();
    // The reply arrived last, so it is the row's last message; its copy is blank too.
    expect(row(store).lastMessage?.content).toBe("re");
    expect(row(store).lastMessage?.parentMessage?.content).toBeNull();
  });

  it("keeps a message blank when its message:created arrives after its delete", async () => {
    const { store } = await renderWithInbox();

    act(() => {
      fakeSocket.trigger("message:deleted", {
        messageId: "late",
        conversationId: "c1",
        userDeletedAt: "2024-01-02T00:00:00.000Z",
      });
      fakeSocket.trigger(
        "message:created",
        makeChatMessage({ id: "late", conversationId: "c1", content: "came back" }),
      );
    });

    const late = store.getState().replyke.chat.messages["c1"].items.find((m) => m.id === "late")!;
    expect(late.content).toBeNull();
    expect(late.userDeletedAt).toBe("2024-01-02T00:00:00.000Z");
    expect(row(store).lastMessage?.content).toBeNull();
  });

  it("message:updated puts the new words in the inbox row", async () => {
    const { store } = await renderWithInbox();

    act(() => {
      fakeSocket.trigger("message:updated", {
        messageId: "m1",
        conversationId: "c1",
        content: "edited",
        gif: null,
        mentions: [],
        metadata: {},
        editedAt: "2024-01-03T00:00:00.000Z",
      });
    });

    expect(row(store).lastMessage?.content).toBe("edited");
    expect(row(store).lastMessage?.editedAt).toBe("2024-01-03T00:00:00.000Z");
  });
});

describe("ChatProvider — chat state on unmount", () => {
  const fill = (store: ReturnType<typeof renderChat>["store"]) =>
    act(() => {
      store.dispatch(setConversationList([makeConversationPreview({ id: "c1" })]));
      store.dispatch(setUnreadSummary({ totalUnread: 2, unreadConversationCount: 1 }));
    });

  it("empties the chat state when the last provider unmounts", () => {
    const { store, unmount } = renderChat();
    fill(store);

    unmount();

    expect(selectConversationList(store.getState())).toEqual([]);
    expect(store.getState().replyke.chat.totalUnreadCount).toBeNull();
  });

  it("keeps it while another provider is still mounted", () => {
    const first = renderChat();
    const second = renderChat();
    fill(first.store);

    first.unmount();
    expect(selectConversationList(first.store.getState())).toHaveLength(1);

    second.unmount();
  });
});

// ── Divergence #16: restrictions ─────────────────────────────────────────────
describe("ChatProvider — a restricted member (Agora)", () => {
  /** A token whose `sub` can be read. Not signed: nothing here verifies it. */
  const lockedToken = `h.${btoa(JSON.stringify({ sub: "user-1" }))}.s`;

  function renderChatAs(accessToken: string) {
    const { Wrapper } = makeProvidersWrapper({
      accessToken,
      beforeRender: ({ axiosPrivate }) =>
        axiosPrivate.mockResponse("get", { totalUnread: 0, unreadConversationCount: 0 }),
    });
    return renderHook(() => useChatConnection(), {
      wrapper: ({ children }) => (
        <Wrapper>
          <ChatProvider>{children}</ChatProvider>
        </Wrapper>
      ),
    });
  }

  const lockNow = () => {
    registerAccessTokenGetter(() => lockedToken);
    noteSuspendedError(
      new SuspendedError({
        reason: null,
        endDate: null,
        restriction: { id: "r-1", kind: "locked", category: "spam" },
      }),
    );
  };

  it("does not refresh the token for a handshake refused as suspended, and asks for a re-read", async () => {
    const refresher = vi.fn(async () => "token-2");
    registerTokenRefresher(refresher);
    const stale = vi.fn();
    const unsubscribe = subscribeRestrictionsStale(stale);
    const { result } = renderChat();

    await refuse("suspended");

    expect(refresher).not.toHaveBeenCalled();
    expect(fakeSocket.connect).not.toHaveBeenCalled();
    expect(result.current.connectionError).toBe("suspended");
    expect(stale).toHaveBeenCalledTimes(1);
    unsubscribe();
  });

  it("opens no socket while the member is locked", async () => {
    lockNow();

    const { result } = renderChatAs(lockedToken);

    expect(io).not.toHaveBeenCalled();
    expect(result.current.connectionError).toBe("suspended");
  });

  it("closes the socket when the member becomes locked, and opens one when the lock clears", async () => {
    const { result } = renderChatAs(lockedToken);
    expect(io).toHaveBeenCalledTimes(1);

    await act(async () => lockNow());
    expect(fakeSocket.disconnect).toHaveBeenCalled();
    expect(result.current.connectionError).toBe("suspended");

    // The server now lists no restriction: the lock clears.
    await act(async () => setFetchedRestrictions("user-1", []));
    expect(io).toHaveBeenCalledTimes(2);
    expect(result.current.connectionError).toBeNull();
  });

  it("leaves another account's socket alone", async () => {
    lockNow();
    const otherToken = `h.${btoa(JSON.stringify({ sub: "user-2" }))}.s`;

    renderChatAs(otherToken);

    expect(io).toHaveBeenCalledTimes(1);
  });
});
