// New in the Agora fork — no upstream counterpart.
// Agora-only chat slice tests: failed sends and the reconnect read (divergence #9).
import { describe, it, expect } from "vitest";

import reducer, {
  addOptimisticMessage,
  discardOptimisticMessage,
  failOptimisticMessage,
  reconcileMessages,
  upsertMessage,
  type ChatState,
} from "./chatSlice";
import { makeChatMessage } from "../../test-utils";
import type { ChatMessage } from "../../interfaces/models/ChatMessage";

const C = "conversation-1";

function at(second: number) {
  return `2024-01-01T00:00:${String(second).padStart(2, "0")}.000Z`;
}

function msg(id: string, second: number, overrides: Partial<ChatMessage> = {}) {
  return makeChatMessage({ id, conversationId: C, createdAt: at(second), ...overrides });
}

function unsent(localId: string, second: number, overrides: Partial<ChatMessage> = {}) {
  return msg(`temp-${localId}`, second, { localId, ...overrides });
}

function stateWith(...messages: ChatMessage[]): ChatState {
  return messages.reduce(
    (state, m) =>
      reducer(state, m.id.startsWith("temp-") ? addOptimisticMessage(m) : upsertMessage(m)),
    reducer(undefined, { type: "@@init" }),
  );
}

const ids = (state: ChatState) => state.messages[C].items.map((m) => m.id);

describe("chatSlice failed sends (Agora)", () => {
  it("does not mark a message failed once the socket has confirmed it", () => {
    let state = stateWith(unsent("local-1", 1));
    state = reducer(state, upsertMessage(msg("message-1", 1, { localId: "local-1" })));
    state = reducer(state, failOptimisticMessage({ conversationId: C, localId: "local-1" }));

    expect(state.messages[C].items).toHaveLength(1);
    expect(state.messages[C].items[0].sendFailed).toBeUndefined();
  });

  it("still marks an unconfirmed entry failed", () => {
    let state = stateWith(unsent("local-1", 1));
    state = reducer(state, failOptimisticMessage({ conversationId: C, localId: "local-1" }));
    expect(state.messages[C].items[0].sendFailed).toBe(true);
  });

  it("a retry with the same localId replaces the failed entry and goes last", () => {
    let state = stateWith(unsent("local-1", 1), unsent("local-2", 2));
    state = reducer(state, failOptimisticMessage({ conversationId: C, localId: "local-1" }));
    state = reducer(state, addOptimisticMessage(unsent("local-1", 3)));

    expect(ids(state)).toEqual(["temp-local-2", "temp-local-1"]);
    expect(state.messages[C].items[1].sendFailed).toBeUndefined();
  });

  it("a retry does not add an entry beside a delivered message", () => {
    let state = stateWith(msg("message-1", 1, { localId: "local-1" }));
    state = reducer(state, addOptimisticMessage(unsent("local-1", 2)));
    expect(ids(state)).toEqual(["message-1"]);
  });

  it("discards an unsent entry and leaves a delivered message alone", () => {
    let state = stateWith(msg("message-1", 1, { localId: "local-1" }), unsent("local-2", 2));
    state = reducer(state, discardOptimisticMessage({ conversationId: C, localId: "local-2" }));
    state = reducer(state, discardOptimisticMessage({ conversationId: C, localId: "local-1" }));
    expect(ids(state)).toEqual(["message-1"]);
  });
});

describe("chatSlice reconcileMessages (Agora)", () => {
  const held = ["message-1", "message-2", "message-3"];

  it("drops a held message the server no longer lists, and adds new ones", () => {
    const state = reducer(
      stateWith(msg("message-1", 1), msg("message-2", 2), msg("message-3", 3)),
      reconcileMessages({
        conversationId: C,
        messages: [msg("message-4", 4), msg("message-3", 3), msg("message-1", 1)],
        hasMore: false,
        heldIds: held,
      }),
    );

    expect(ids(state)).toEqual(["message-1", "message-3", "message-4"]);
    expect(state.messages[C].newestMessageId).toBe("message-4");
    expect(state.messages[C].hasMore).toBe(false);
  });

  it("takes the server's copy of an edited or deleted message", () => {
    const state = reducer(
      stateWith(
        msg("message-1", 1, { content: "old" }),
        msg("message-2", 2, { content: "secret", files: [{ id: "file-1" }] as never }),
      ),
      reconcileMessages({
        conversationId: C,
        messages: [
          msg("message-2", 2, { content: null, userDeletedAt: at(9) }),
          msg("message-1", 1, { content: "new", editedAt: at(8) }),
        ],
        hasMore: false,
        heldIds: held,
      }),
    );

    const [first, second] = state.messages[C].items;
    expect(first.content).toBe("new");
    expect(first.editedAt).toBe(at(8));
    expect(second.content).toBeNull();
    expect(second.userDeletedAt).toBe(at(9));
    expect(second.files).toBeUndefined();
  });

  it("keeps the files and grants a live message already had", () => {
    const grants = { total: 5, count: 1, viewerTotal: 5 };
    const files = [{ id: "file-1" }] as never;
    const state = reducer(
      stateWith(msg("message-1", 1, { files, grants })),
      reconcileMessages({
        conversationId: C,
        messages: [msg("message-1", 1)],
        hasMore: false,
        heldIds: held,
      }),
    );

    expect(state.messages[C].items[0].files).toEqual(files);
    expect(state.messages[C].items[0].grants).toEqual(grants);
  });

  it("keeps messages older than the read when the server has more", () => {
    const state = reducer(
      stateWith(msg("message-1", 1), msg("message-2", 2), msg("message-3", 3)),
      reconcileMessages({
        conversationId: C,
        messages: [msg("message-3", 3), msg("message-2", 2)],
        hasMore: true,
        heldIds: held,
      }),
    );

    expect(ids(state)).toEqual(["message-1", "message-2", "message-3"]);
    expect(state.messages[C].hasMore).toBe(true);
  });

  it("keeps unsent entries last, thread replies, and messages that arrived during the read", () => {
    const state = reducer(
      stateWith(
        msg("message-1", 1),
        msg("reply-1", 2, { parentMessageId: "message-1" }),
        msg("message-live", 5),
        unsent("local-1", 3),
      ),
      reconcileMessages({
        conversationId: C,
        messages: [msg("message-4", 4), msg("message-1", 1)],
        hasMore: false,
        heldIds: ["message-1"],
      }),
    );

    expect(ids(state)).toEqual([
      "message-1",
      "reply-1",
      "message-4",
      "message-live",
      "temp-local-1",
    ]);
  });

  it("replaces a failed entry with the server's copy when the server returns its localId", () => {
    let state = stateWith(msg("message-1", 1), unsent("local-1", 2));
    state = reducer(state, failOptimisticMessage({ conversationId: C, localId: "local-1" }));
    state = reducer(
      state,
      reconcileMessages({
        conversationId: C,
        messages: [msg("message-2", 2, { localId: "local-1" }), msg("message-1", 1)],
        hasMore: false,
        heldIds: ["message-1"],
      }),
    );

    expect(ids(state)).toEqual(["message-1", "message-2"]);
  });

  it("replace: drops the held window when the read stopped short of it", () => {
    const state = reducer(
      stateWith(msg("message-1", 1), msg("message-2", 2), unsent("local-1", 3)),
      reconcileMessages({
        conversationId: C,
        messages: [msg("message-9", 9), msg("message-8", 8)],
        hasMore: true,
        heldIds: ["message-1", "message-2"],
        replace: true,
      }),
    );

    expect(ids(state)).toEqual(["message-8", "message-9", "temp-local-1"]);
    expect(state.messages[C].oldestMessageId).toBe("message-8");
    expect(state.messages[C].hasMore).toBe(true);
  });
});
