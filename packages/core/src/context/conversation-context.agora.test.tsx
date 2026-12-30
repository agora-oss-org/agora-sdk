// New in the Agora fork — no upstream counterpart.
// Agora-only ConversationProvider tests: read marks that follow the reader, the read after
// a reconnect, lost access, a failed first page and the member list switch (divergence #9).
import React from "react";
import { describe, it, expect, afterEach, vi } from "vitest";
import { act, renderHook, waitFor } from "@testing-library/react";

import {
  resetAxiosMocks,
  makeAuthUser,
  makeChatMessage,
  makeConversationPreview,
} from "../test-utils";
import {
  addOptimisticMessage,
  incrementUnread,
  setConversationList,
  upsertMessage,
} from "../store/slices/chatSlice";
import { makeProvidersWrapper, createFakeSocket, type FakeSocket } from "./testHelpers";
import { ChatContext, type ChatContextValue } from "./chat-context";
import {
  ConversationProvider,
  useConversationContext,
  type ConversationProviderProps,
} from "./conversation-context";

afterEach(() => {
  vi.useRealTimers();
  resetAxiosMocks();
});

const C = "conversation-1";
const MESSAGES_URL = `/test-project/chat/conversations/${C}/messages`;
const MEMBERS_URL = `/test-project/chat/conversations/${C}/members`;
const READ_URL = `/test-project/chat/conversations/${C}/read`;

function at(second: number) {
  return `2024-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;
}

function msg(id: string, second: number, overrides: Parameters<typeof makeChatMessage>[0] = {}) {
  return makeChatMessage({ id, conversationId: C, createdAt: at(second), ...overrides });
}

type Handles = ReturnType<typeof makeProvidersWrapper>;

function mount(
  props: Partial<ConversationProviderProps> = {},
  options: {
    firstPage?: unknown;
    firstPageStatus?: number;
    userId?: string;
  } = {},
) {
  const fakeSocket: FakeSocket = createFakeSocket();
  fakeSocket.connected = true;
  const registerActiveConversation = vi.fn();
  const chat: ChatContextValue = {
    socket: fakeSocket as never,
    connected: true,
    registerActiveConversation,
    unregisterActiveConversation: vi.fn(),
  };

  const handles: Handles = makeProvidersWrapper({
    user: makeAuthUser({ id: options.userId ?? "user-me" }),
    beforeRender: ({ axiosPrivate }) => {
      if (options.firstPageStatus) axiosPrivate.mockError("get", options.firstPageStatus);
      else axiosPrivate.mockResponse("get", options.firstPage ?? { messages: [], hasMore: false });
      if (props.loadMembers !== false) axiosPrivate.mockResponse("get", { data: [] });
    },
  });

  const view = renderHook(() => useConversationContext(), {
    wrapper: ({ children }) => (
      <handles.Wrapper>
        <ChatContext.Provider value={chat}>
          <ConversationProvider conversationId={C} {...props}>
            {children}
          </ConversationProvider>
        </ChatContext.Provider>
      </handles.Wrapper>
    ),
  });

  const gets = (url: string) => handles.axiosPrivate.calls("get").filter((c) => c.url === url);
  const reads = () => handles.axiosPrivate.calls("post").filter((c) => c.url === READ_URL);
  const ids = () => view.result.current.messages!.map((m) => m.id);

  return { ...handles, ...view, fakeSocket, registerActiveConversation, gets, reads, ids };
}

async function reconnect(fakeSocket: FakeSocket) {
  await act(async () => {
    fakeSocket.trigger("connect");
  });
}

describe("ConversationProvider read marks (Agora)", () => {
  it("autoMarkRead={false}: marks nothing on fetch, live message, confirmed send or reconnect", async () => {
    const t = mount(
      { autoMarkRead: false },
      { firstPage: { messages: [msg("message-1", 1)], hasMore: false } },
    );
    t.store.dispatch(setConversationList([makeConversationPreview({ id: C, unreadCount: 3 })]));
    await waitFor(() => expect(t.ids()).toEqual(["message-1"]));

    // Live message.
    act(() => void t.store.dispatch(upsertMessage(msg("message-2", 2))));
    // Confirmed send.
    act(() => {
      t.store.dispatch(addOptimisticMessage(msg("temp-local-1", 3, { localId: "local-1" })));
      t.store.dispatch(upsertMessage(msg("message-3", 3, { localId: "local-1" })));
    });
    // Reconnect read.
    t.axiosPrivate.mockResponse("get", {
      messages: [msg("message-4", 4), msg("message-3", 3), msg("message-2", 2), msg("message-1", 1)],
      hasMore: false,
    });
    await reconnect(t.fakeSocket);
    await waitFor(() => expect(t.ids()).toContain("message-4"));

    expect(t.reads()).toHaveLength(0);
    // The badge is not cleared for a reader who may not be looking, and keeps counting.
    expect(t.store.getState().replyke.chat.conversationList.items[0].unreadCount).toBe(3);
    expect(t.registerActiveConversation).not.toHaveBeenCalled();
  });

  it("autoMarkRead={false}: markRead() marks the newest message once and clears the badge", async () => {
    const t = mount(
      { autoMarkRead: false },
      { firstPage: { messages: [msg("message-2", 2), msg("message-1", 1)], hasMore: false } },
    );
    t.store.dispatch(setConversationList([makeConversationPreview({ id: C, unreadCount: 0 })]));
    act(() => void t.store.dispatch(incrementUnread(C)));
    await waitFor(() => expect(t.ids()).toEqual(["message-1", "message-2"]));

    t.axiosPrivate.mockResponse("post", { success: true });
    await act(async () => {
      await t.result.current.markRead!();
      await t.result.current.markRead!();
    });

    expect(t.reads()).toHaveLength(1);
    expect(t.reads()[0].body).toEqual({ messageId: "message-2" });
    expect(t.store.getState().replyke.chat.conversationList.items[0].unreadCount).toBe(0);
  });

  it("markRead(messageId) marks that message, and never an unsent one", async () => {
    const t = mount(
      { autoMarkRead: false },
      { firstPage: { messages: [msg("message-2", 2), msg("message-1", 1)], hasMore: false } },
    );
    await waitFor(() => expect(t.ids()).toHaveLength(2));

    t.axiosPrivate.mockResponse("post", { success: true });
    await act(async () => {
      await t.result.current.markRead!("temp-local-1");
      await t.result.current.markRead!("message-1");
    });

    expect(t.reads().map((c) => c.body)).toEqual([{ messageId: "message-1" }]);
  });

  it("markRead() after a new message arrives marks that message", async () => {
    const t = mount(
      { autoMarkRead: false },
      { firstPage: { messages: [msg("message-1", 1)], hasMore: false } },
    );
    await waitFor(() => expect(t.ids()).toEqual(["message-1"]));

    t.axiosPrivate.mockResponse("post", { success: true });
    t.axiosPrivate.mockResponse("post", { success: true });
    await act(async () => {
      await t.result.current.markRead!();
    });
    await act(async () => {
      t.store.dispatch(upsertMessage(msg("message-2", 2)));
    });
    await act(async () => {
      await t.result.current.markRead!();
    });

    expect(t.reads().map((c) => c.body)).toEqual([
      { messageId: "message-1" },
      { messageId: "message-2" },
    ]);
  });

  it("the default still marks by itself, and markRead() then sends nothing more", async () => {
    const t = mount({}, { firstPage: { messages: [msg("message-1", 1)], hasMore: false } });
    await waitFor(() => expect(t.reads()).toHaveLength(1));

    await act(async () => {
      await t.result.current.markRead!();
    });
    expect(t.reads()).toHaveLength(1);
    expect(t.registerActiveConversation).toHaveBeenCalledWith(C);
  });
});

describe("ConversationProvider reconnect read (Agora)", () => {
  const firstPage = {
    messages: [msg("message-3", 3), msg("message-2", 2, { content: "harmful" }), msg("message-1", 1)],
    hasMore: true,
  };

  it("drops a removed message, blanks a deleted one, applies an edit and adds new ones", async () => {
    const t = mount({}, { firstPage });
    await waitFor(() => expect(t.ids()).toHaveLength(3));

    t.axiosPrivate.mockResponse("get", {
      messages: [
        msg("message-4", 4),
        msg("message-3", 3, { content: "edited", editedAt: at(9) }),
        // message-2 was removed by a moderator: the server leaves it out.
        msg("message-1", 1, { content: null, userDeletedAt: at(8) }),
      ],
      hasMore: true,
    });
    await reconnect(t.fakeSocket);

    await waitFor(() => expect(t.ids()).toEqual(["message-1", "message-3", "message-4"]));
    const [first, third] = t.result.current.messages!;
    expect(first.content).toBeNull();
    expect(first.userDeletedAt).toBe(at(8));
    expect(third.content).toBe("edited");
    expect(t.result.current.hasMore).toBe(true);

    const call = t.gets(MESSAGES_URL)[1];
    expect(call.config?.params).toMatchObject({ limit: 100, sort: "desc" });
    expect(call.config?.params.before).toBeUndefined();
    expect(call.config?.params.after).toBeUndefined();
  });

  it("follows hasMore back to the oldest held message", async () => {
    const t = mount({}, { firstPage });
    await waitFor(() => expect(t.ids()).toHaveLength(3));

    t.axiosPrivate.mockResponse("get", { messages: [msg("message-6", 6), msg("message-5", 5)], hasMore: true });
    t.axiosPrivate.mockResponse("get", { messages: [msg("message-4", 4), msg("message-3", 3)], hasMore: true });
    t.axiosPrivate.mockResponse("get", { messages: [msg("message-1", 1), msg("message-0", 0)], hasMore: false });
    await reconnect(t.fakeSocket);

    await waitFor(() =>
      expect(t.ids()).toEqual(["message-0", "message-1", "message-3", "message-4", "message-5", "message-6"]),
    );
    const calls = t.gets(MESSAGES_URL);
    expect(calls).toHaveLength(4);
    expect(calls[2].config?.params.before).toBe(at(5));
    expect(calls[3].config?.params.before).toBe(at(3));
    expect(t.result.current.hasMore).toBe(false);
  });

  it("tries a failed read again", async () => {
    const t = mount({}, { firstPage });
    await waitFor(() => expect(t.ids()).toHaveLength(3));

    vi.useFakeTimers();
    t.axiosPrivate.mockError("get", 500);
    t.axiosPrivate.mockResponse("get", { messages: [msg("message-4", 4)], hasMore: false });
    await reconnect(t.fakeSocket);
    expect(t.gets(MESSAGES_URL)).toHaveLength(2);
    expect(t.ids()).toHaveLength(3);

    await act(async () => {
      await vi.advanceTimersByTimeAsync(2_000);
    });
    expect(t.gets(MESSAGES_URL)).toHaveLength(3);
    expect(t.ids()).toEqual(["message-4"]);
  });

  it("a 403 means the reader is no longer a member: onLeft, and no retry", async () => {
    const onLeft = vi.fn();
    const onDeleted = vi.fn();
    const t = mount({ onLeft, onDeleted }, { firstPage });
    await waitFor(() => expect(t.ids()).toHaveLength(3));

    vi.useFakeTimers();
    t.axiosPrivate.mockError("get", 403, { code: "chat/not-a-member" });
    await reconnect(t.fakeSocket);

    expect(onLeft).toHaveBeenCalledTimes(1);
    expect(onDeleted).not.toHaveBeenCalled();
    expect(t.fakeSocket.emit).toHaveBeenCalledWith("leave:conversation", { conversationId: C });

    await act(async () => {
      await vi.advanceTimersByTimeAsync(60_000);
    });
    expect(t.gets(MESSAGES_URL)).toHaveLength(2);
  });

  it("a 404 means the conversation was deleted: onDeleted", async () => {
    const onLeft = vi.fn();
    const onDeleted = vi.fn();
    const t = mount({ onLeft, onDeleted }, { firstPage });
    await waitFor(() => expect(t.ids()).toHaveLength(3));

    t.axiosPrivate.mockError("get", 404);
    await reconnect(t.fakeSocket);

    expect(onDeleted).toHaveBeenCalledTimes(1);
    expect(onLeft).not.toHaveBeenCalled();
  });
});

describe("ConversationProvider lost access, first page and members (Agora)", () => {
  it("member:left about the signed-in user calls onLeft; about someone else it does not", async () => {
    const onLeft = vi.fn();
    const t = mount({ onLeft });
    await waitFor(() => expect(t.result.current.messagesLoading).toBe(false));

    act(() => t.fakeSocket.trigger("member:left", { conversationId: C, userId: "user-other" }));
    expect(onLeft).not.toHaveBeenCalled();

    act(() => t.fakeSocket.trigger("member:left", { conversationId: C, userId: "user-me" }));
    expect(onLeft).toHaveBeenCalledTimes(1);
  });

  it("reports a failed first page and loads it again with refetch()", async () => {
    const t = mount({}, { firstPageStatus: 500 });
    await waitFor(() => expect(t.result.current.loadFailed).toBe(true));
    expect(t.result.current.errorStatus).toBe(500);
    expect(t.result.current.messagesLoading).toBe(false);

    t.axiosPrivate.mockResponse("get", { messages: [msg("message-1", 1)], hasMore: false });
    await act(async () => {
      await t.result.current.refetch!();
    });

    expect(t.result.current.loadFailed).toBe(false);
    expect(t.result.current.errorStatus).toBeNull();
    expect(t.ids()).toEqual(["message-1"]);
    // The member list was not read a second time.
    expect(t.gets(MEMBERS_URL)).toHaveLength(1);
  });

  it("loadMembers={false} reads no member list and keeps members empty", async () => {
    const t = mount({ loadMembers: false });
    await waitFor(() => expect(t.result.current.messagesLoading).toBe(false));

    act(() =>
      t.fakeSocket.trigger("member:joined", {
        conversationId: C,
        member: { id: "member-1", userId: "user-other" },
      }),
    );

    expect(t.gets(MEMBERS_URL)).toHaveLength(0);
    expect(t.result.current.members).toEqual([]);
  });
});
