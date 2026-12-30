// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — repointed the hardcoded Replyke chat
// socket origin to a self-hosted, Replyke-compatible Agora backend.
// Upstream bug fixes we carry (divergence #9): a refused handshake refreshes the access
// token once and connects again, and is reported (useChatConnection) when that
// does not help; the chat state is emptied when the last provider unmounts;
// conversation:created refetches the unread summary; a deleted, removed or edited message
// is also updated in the inbox row's lastMessage and (when hidden) in the copies that
// quotes and replies hold, and a message:created that arrives after its own delete stays
// blank.
// Divergence #16: no socket while the member is locked, and a handshake refused as
// "suspended" is reported without a token refresh; the socket comes back when the lock clears.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.

import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
} from "react";
import { io, Socket } from "socket.io-client";
import { useReplykeDispatch, useReplykeSelector } from "../store/hooks";
import { selectAccessToken } from "../store/slices/authSlice";
import { selectUser } from "../store/slices/userSlice";
import { selectUser as selectAuthUser } from "../store/slices/authSlice";
import useProject from "../hooks/projects/useProject";
import { getSocketUrl } from "../config/runtime";
import type { ServerToClientEvents, ClientToServerEvents } from "../types/socket";
import {
  upsertMessage,
  upsertConversationPreview,
  insertConversationPreview,
  removeConversationPreview,
  incrementUnread,
  setSocketConnected,
  setTypingUsers,
  updateReactions,
  updateGrants,
  setConversation,
  setUnreadSummary,
  selectConversationList,
  resetChat,
} from "../store/slices/chatSlice";
import { getTokenRefresher } from "../config/runtime";
import { refreshAccessToken } from "../config/refreshAccessToken";
import {
  getRestrictionSnapshot,
  notifyRestrictionsStale,
  subscribeRestrictions,
} from "../helpers/restrictionState";
import { readJwtSub } from "../utils/jwt";
import {
  blankHiddenChatMessage,
  blankHiddenReferences,
  type HiddenChatMessage,
} from "../helpers/hideChatMessage";
import useAxiosPrivate from "../config/useAxiosPrivate";
import useFetchConversationPreview from "../hooks/chat/conversations/useFetchConversationPreview";
import type { ChatMessage } from "../interfaces/models/ChatMessage";
import type {
  Conversation,
  ConversationPreview,
} from "../interfaces/models/Conversation";

// ─── Context shape ────────────────────────────────────────────────────────────

export interface ChatContextValue {
  socket: Socket<ServerToClientEvents, ClientToServerEvents> | null;
  connected: boolean;
  /** Called by ConversationProvider on mount to suppress unread increments */
  registerActiveConversation: (id: string) => void;
  /** Called by ConversationProvider on unmount */
  unregisterActiveConversation: (id: string) => void;
}

// Agora: the state of the connection, kept in a context of its own so that
// `ChatContextValue` stays upstream's (code that builds one by hand keeps compiling).
export interface ChatConnectionValue {
  connected: boolean;
  /**
   * Why the server refused the connection, once a token refresh did not help — the server's
   * own word, such as "unauthorized" or "suspended". Null while connected, while connecting,
   * and while socket.io is retrying a network failure by itself. When it is set the socket
   * has stopped trying: call `reconnect()`.
   */
  connectionError: string | null;
  /** Try to connect again after `connectionError`. Does nothing while connected. */
  reconnect: () => void;
}

const ChatConnectionContext = createContext<ChatConnectionValue>({
  connected: false,
  connectionError: null,
  reconnect: () => {},
});

/** Agora: the chat socket's connection state. Use inside a `ChatProvider`. */
export function useChatConnection(): ChatConnectionValue {
  return useContext(ChatConnectionContext);
}

// Agora: the chat state is one per store, not one per provider. Count the mounted providers
// so that it is emptied when the last one goes, and not under a provider still on screen
// (a navigation stack keeps the previous screen's provider mounted behind the new one).
let mountedChatProviders = 0;

// Agora: how long a hidden message's id is remembered, for a `message:created` of the same
// message that arrives after its delete (a send racing a delete).
const HIDDEN_MEMORY_MS = 60_000;

export const ChatContext = createContext<ChatContextValue>({
  socket: null,
  connected: false,
  registerActiveConversation: () => {},
  unregisterActiveConversation: () => {},
});

// ─── Hook ────────────────────────────────────────────────────────────────────

export function useChatContext(): ChatContextValue {
  return useContext(ChatContext);
}

// ─── Provider ────────────────────────────────────────────────────────────────

export interface ChatProviderProps {
  children: ReactNode;
}

export const ChatProvider: React.FC<ChatProviderProps> = ({ children }) => {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();
  const axiosPrivate = useAxiosPrivate();

  const accessToken = useReplykeSelector(selectAccessToken);
  const user = useReplykeSelector(selectUser);
  const authUser = useReplykeSelector(selectAuthUser);
  const currentUser = user || authUser;

  // Keep mutable refs for values the socket handlers need without closing over stale state
  const currentUserIdRef = useRef<string | null>(currentUser?.id ?? null);
  useEffect(() => {
    currentUserIdRef.current = currentUser?.id ?? null;
  }, [currentUser]);

  // Fresh snapshot of messages for socket handlers that need to find a message by id
  const messagesRef = useRef<Record<string, { items: ChatMessage[] }>>({});
  const allMessages = useReplykeSelector((state: any) => state.replyke.chat.messages as Record<string, { items: ChatMessage[] }>);
  useEffect(() => {
    messagesRef.current = allMessages;
  }, [allMessages]);

  // Fresh snapshot of conversations for conversation:updated merging
  const conversationsRef = useRef<Record<string, { data: Conversation | null }>>({});
  const allConversations = useReplykeSelector((state: any) => state.replyke.chat.conversations as Record<string, { data: Conversation | null }>);
  useEffect(() => {
    conversationsRef.current = allConversations;
  }, [allConversations]);

  // Fresh snapshot of the loaded inbox list — socket handlers consult this to
  // decide whether a conversation is already represented (loaded) or needs a
  // fetch-and-insert.
  const conversationListRef = useRef<ConversationPreview[]>([]);
  const conversationList = useReplykeSelector(selectConversationList);
  useEffect(() => {
    conversationListRef.current = conversationList;
  }, [conversationList]);

  // Single-preview fetcher, kept in a ref so the socket effect (which binds its
  // handlers once) always calls the latest closure without re-subscribing.
  const fetchConversationPreview = useFetchConversationPreview();
  const fetchPreviewRef = useRef(fetchConversationPreview);
  useEffect(() => {
    fetchPreviewRef.current = fetchConversationPreview;
  }, [fetchConversationPreview]);

  // Socket state (tracked in React state so context consumers re-render when it changes)
  const [socketState, setSocketState] = useState<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const [connected, setConnected] = useState(false);
  // Agora: see `connectionError` on ChatConnectionValue.
  const [connectionError, setConnectionError] = useState<string | null>(null);
  // Agora: whether the one token refresh allowed per refusal has been spent. Cleared by a
  // successful connect and by `reconnect()`.
  const refusalRefreshSpent = useRef(false);

  // Mutable refs that don't need to trigger re-renders
  const socketRef = useRef<Socket<ServerToClientEvents, ClientToServerEvents> | null>(null);
  const prevTokenRef = useRef<string | null>(null);

  // Set of conversationIds currently open — prevents unread bumps for active views
  const activeConversationIds = useRef<Set<string>>(new Set());

  // Typing timers per conversation: conversationId → Map<userId, timer>
  const typingTimers = useRef<Map<string, Map<string, ReturnType<typeof setTimeout>>>>(new Map());

  // conversationIds with a single-preview fetch in flight — dedupes bursts of
  // events for the same not-loaded conversation into a single network call.
  const inFlightPreviews = useRef<Set<string>>(new Set());

  // Agora: messages hidden a moment ago, id → how and when. See `hideEverywhere`.
  const recentlyHidden = useRef<Map<string, HiddenChatMessage & { at: number }>>(new Map());

  // Debounce timer for the authoritative unread-summary refetch (the only
  // correct source of truth for not-loaded global counters).
  const unreadDebounceRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Tracks whether the socket has connected at least once, so the unread
  // summary is refetched only on *re*connect (mount already fetches it).
  const hasConnectedRef = useRef(false);

  const registerActiveConversation = useCallback((id: string) => {
    activeConversationIds.current.add(id);
  }, []);

  const unregisterActiveConversation = useCallback((id: string) => {
    activeConversationIds.current.delete(id);
  }, []);

  // Helper: cancel a pending typing-timeout for a user in a conversation
  const clearTypingTimer = useCallback((conversationId: string, userId: string) => {
    const convMap = typingTimers.current.get(conversationId);
    if (!convMap) return;
    const timer = convMap.get(userId);
    if (timer !== undefined) {
      clearTimeout(timer);
      convMap.delete(userId);
    }
  }, []);

  // Helper: find a loaded message by id. Message-scoped socket events carry the
  // conversationId, which narrows the search to that one bucket; the full scan
  // is the fallback for servers predating that field on the payload.
  const findMessage = useCallback(
    (messageId: string, conversationId?: string): ChatMessage | null => {
      if (conversationId) {
        const bucket = messagesRef.current[conversationId];
        return bucket?.items?.find((m) => m.id === messageId) ?? null;
      }
      for (const bucket of Object.values(messagesRef.current)) {
        const found = bucket.items?.find((m) => m.id === messageId);
        if (found) return found;
      }
      return null;
    },
    []
  );

  // Helper: remove a userId from the Redux typing list for a conversation
  const removeTypingUser = useCallback(
    (conversationId: string, userId: string) => {
      // We can't use the selector inside a callback without re-reading,
      // so we derive the current array from the state ref we keep in messagesRef.
      // Actually for typing we need the current typingUsers — but that's a separate ref.
      // Simplest: dispatch with the current stored typing users derived from our own
      // typing timer map (we know who is in the map = who is typing).
      const convMap = typingTimers.current.get(conversationId);
      const typingUserIds = convMap ? Array.from(convMap.keys()) : [];
      dispatch(
        setTypingUsers({
          conversationId,
          userIds: typingUserIds.filter((id) => id !== userId),
        })
      );
    },
    [dispatch]
  );

  // ── Authoritative unread-summary refetch ─────────────────────────────────────
  // Fetches the server's total unread counts and writes them into the store.
  // This is the single source of truth for global counters whenever an event
  // touches a conversation not represented in the loaded list (insert/remove of
  // a not-loaded conversation) — client-side arithmetic there is the
  // double-count trap the live-list plan forbids.
  const refetchUnreadSummary = useCallback(async (): Promise<void> => {
    if (!projectId || !accessToken) return;
    try {
      const { data } = await axiosPrivate.get<{
        totalUnread: number;
        unreadConversationCount: number;
      }>(`/${projectId}/chat/conversations/unread-count`);
      dispatch(
        setUnreadSummary({
          totalUnread: data.totalUnread,
          unreadConversationCount: data.unreadConversationCount,
        })
      );
    } catch {
      // Non-critical — badge will update via socket events as messages arrive
    }
  }, [projectId, accessToken, axiosPrivate, dispatch]);

  // Keep the latest refetch closure in a ref so the debounce/socket handlers
  // (bound once) always call the current one.
  const refetchUnreadSummaryRef = useRef(refetchUnreadSummary);
  useEffect(() => {
    refetchUnreadSummaryRef.current = refetchUnreadSummary;
  }, [refetchUnreadSummary]);

  // Debounced trigger — collapses a burst of events across many not-loaded
  // conversations into a single authoritative summary refetch.
  const scheduleUnreadSummaryRefetch = useCallback(() => {
    if (unreadDebounceRef.current) clearTimeout(unreadDebounceRef.current);
    unreadDebounceRef.current = setTimeout(() => {
      unreadDebounceRef.current = null;
      void refetchUnreadSummaryRef.current();
    }, 800);
  }, []);

  // Fetch a single preview for a not-loaded conversation and insert it into the
  // inbox. Deduped by in-flight set; no-ops if the conversation is (now) loaded.
  // Errors are swallowed — the reconnect refresh / next event self-heals.
  const fetchAndInsertPreview = useCallback(
    async (conversationId: string): Promise<void> => {
      if (inFlightPreviews.current.has(conversationId)) return;
      if (conversationListRef.current.some((c) => c.id === conversationId)) {
        return;
      }
      inFlightPreviews.current.add(conversationId);
      try {
        const preview = await fetchPreviewRef.current({ conversationId });
        dispatch(insertConversationPreview(preview));
      } catch {
        // ignore — self-heals via reconnect refresh or a later event
      } finally {
        inFlightPreviews.current.delete(conversationId);
      }
    },
    [dispatch]
  );

  // Agora: a message was deleted by its author or removed by a moderator. The handlers
  // below update the message itself, as upstream does; this covers the other places its
  // words are held: the inbox row showing it as the last message, and the copy inside any
  // loaded message (or inbox row) that quotes it or replies to it. The event can arrive for
  // a message nothing here shows, so everything is matched on the id.
  const hideEverywhere = useCallback(
    (messageId: string, hidden: HiddenChatMessage): void => {
      const now = Date.now();
      recentlyHidden.current.forEach((entry, id) => {
        if (now - entry.at > HIDDEN_MEMORY_MS) recentlyHidden.current.delete(id);
      });
      recentlyHidden.current.set(messageId, { ...hidden, at: now });

      Object.values(messagesRef.current).forEach((bucket) => {
        bucket.items?.forEach((m) => {
          const updated = blankHiddenReferences(m, messageId, hidden);
          if (updated) dispatch(upsertMessage(updated));
        });
      });

      conversationListRef.current.forEach((preview) => {
        const last = preview.lastMessage;
        if (!last) return;
        const isLast = last.id === messageId;
        const lastMessage = isLast
          ? blankHiddenChatMessage(last, hidden)
          : blankHiddenReferences(last, messageId, hidden);
        if (!lastMessage) return;
        dispatch(
          upsertConversationPreview({
            conversationId: preview.id,
            patch: { lastMessage },
          })
        );

        // After a removal the server's inbox answers with the previous visible message:
        // ask for the row again. (A deleted message stays the row's last one, blank.)
        if (isLast && hidden.kind === "removed") {
          const conversationId = preview.id;
          if (inFlightPreviews.current.has(conversationId)) return;
          inFlightPreviews.current.add(conversationId);
          fetchPreviewRef
            .current({ conversationId })
            .then((fresh) => dispatch(insertConversationPreview(fresh)))
            .catch(() => {
              // ignore — the row is blank already, and the next refresh corrects it
            })
            .finally(() => inFlightPreviews.current.delete(conversationId));
        }
      });
    },
    [dispatch]
  );

  // Remove a conversation from the inbox and reconcile the globals. If the row
  // was loaded, removeConversationPreview adjusts the counters exactly from its
  // known unreadCount; if it was NOT loaded we can't know its unread, so defer
  // to the debounced authoritative refetch instead of guessing.
  const removeAndReconcile = useCallback(
    (conversationId: string): void => {
      const wasLoaded = conversationListRef.current.some(
        (c) => c.id === conversationId
      );
      dispatch(removeConversationPreview(conversationId));
      if (!wasLoaded) scheduleUnreadSummaryRefetch();
    },
    [dispatch, scheduleUnreadSummaryRefetch]
  );

  // ── Unread summary fetch on mount / auth change ──────────────────────────────
  // Fetch total unread counts once auth is ready so global badges (e.g. sidebar)
  // are accurate before the user ever loads the conversation list.
  useEffect(() => {
    void refetchUnreadSummary();
  }, [refetchUnreadSummary]);

  // ── Main socket creation effect ─────────────────────────────────────────────
  const hasToken = Boolean(accessToken);

  // Agora (divergence #16): a locked member's handshake is refused, so there is no socket
  // while the lock holds. `locked` is in the effect's dependencies, so the socket is made
  // again when the lock clears.
  const lockedUserId = useSyncExternalStore(
    subscribeRestrictions,
    () => getRestrictionSnapshot().lockedUserId,
    () => getRestrictionSnapshot().lockedUserId,
  );
  const locked = lockedUserId !== null && lockedUserId === readJwtSub(accessToken);

  useEffect(() => {
    if (!projectId || !accessToken || locked) return;

    const socketUrl = getSocketUrl();
    const socket = io(socketUrl, {
      auth: { token: accessToken },
      query: { projectId },
      autoConnect: true,
    }) as Socket<ServerToClientEvents, ClientToServerEvents>;

    socketRef.current = socket;
    setSocketState(socket);
    prevTokenRef.current = accessToken;

    // ── Connection state ────────────────────────────────────────────────────
    socket.on("connect", () => {
      setConnected(true);
      dispatch(setSocketConnected(true));
      refusalRefreshSpent.current = false;
      setConnectionError(null);
      // Reconnect reconciliation: on every connect *after* the first, the
      // socket has re-registered its rooms server-side; refetch the
      // authoritative unread summary to correct anything missed while down.
      // (useConversations refreshes the list itself on the same transition.)
      if (hasConnectedRef.current) {
        void refetchUnreadSummaryRef.current();
      }
      hasConnectedRef.current = true;
    });

    socket.on("disconnect", () => {
      setConnected(false);
      dispatch(setSocketConnected(false));
    });

    // ── connect_error (Agora) ───────────────────────────────────────────────
    // socket.io-client retries a network failure by itself (`socket.active` stays true),
    // but stops for good when the server refuses the handshake — which is what an expired
    // token on a phone that sat idle gets. Refresh the token once and connect again; if
    // that does not help, report it and stop, so nothing loops.
    socket.on("connect_error", (err) => {
      if (socket.active) return;
      const reason = err?.message || "refused";

      // Agora (divergence #16): refused for a restriction, which a new token does not
      // change. Report it and let useRestrictions read what the restriction is.
      if (reason === "suspended") {
        setConnectionError(reason);
        notifyRestrictionsStale();
        return;
      }

      if (refusalRefreshSpent.current) {
        setConnectionError(reason);
        return;
      }
      refusalRefreshSpent.current = true;
      const refusedToken = prevTokenRef.current;

      void refreshAccessToken(getTokenRefresher())
        .catch(() => undefined)
        .then((token) => {
          if (socketRef.current !== socket) return; // torn down meanwhile
          if (!token || token === refusedToken) {
            setConnectionError(reason);
            return;
          }
          // The token-refresh effect below reconnects when the store's token changes. If
          // it has already run for this token, leave the connection to it.
          if (prevTokenRef.current === token) return;
          prevTokenRef.current = token;
          (socket as any).auth = { token };
          socket.connect();
        });
    });

    // ── message:created ─────────────────────────────────────────────────────
    socket.on("message:created", (message) => {
      // Agora: a send racing a delete can deliver this after the message's own delete
      // event. Keep it blank, or the words would come back.
      const hidden = recentlyHidden.current.get(message.id);
      if (hidden) message = blankHiddenChatMessage(message, hidden);

      dispatch(upsertMessage(message));

      const isLoaded = conversationListRef.current.some(
        (c) => c.id === message.conversationId
      );

      if (isLoaded) {
        // Already in the inbox — bump + reorder and increment unread as before.
        dispatch(
          upsertConversationPreview({
            conversationId: message.conversationId,
            patch: {
              lastMessageAt: message.createdAt,
              lastMessage: message,
            },
          })
        );
        if (!activeConversationIds.current.has(message.conversationId)) {
          dispatch(incrementUnread(message.conversationId));
        }
      } else {
        // Not loaded (paginated out, or brand new with a first message):
        // fetch-and-insert the preview so it bumps to the top, and let the
        // debounced authoritative refetch own the global counters — never
        // guess them from client arithmetic for not-loaded conversations.
        void fetchAndInsertPreview(message.conversationId);
        scheduleUnreadSummaryRefetch();
      }
    });

    // ── message:updated ─────────────────────────────────────────────────────
    socket.on("message:updated", (payload) => {
      const existing = findMessage(payload.messageId, payload.conversationId);
      if (existing) {
        dispatch(
          upsertMessage({
            ...existing,
            content: payload.content,
            gif: payload.gif,
            mentions: payload.mentions,
            metadata: payload.metadata,
            editedAt: payload.editedAt,
          })
        );
      }

      // Agora: the inbox row showing this message as the last one gets the new words too.
      const preview = conversationListRef.current.find(
        (c) => c.lastMessage?.id === payload.messageId
      );
      if (preview?.lastMessage) {
        dispatch(
          upsertConversationPreview({
            conversationId: preview.id,
            patch: {
              lastMessage: {
                ...preview.lastMessage,
                content: payload.content,
                gif: payload.gif,
                mentions: payload.mentions,
                metadata: payload.metadata,
                editedAt: payload.editedAt,
              },
            },
          })
        );
      }
    });

    // ── message:deleted ─────────────────────────────────────────────────────
    socket.on("message:deleted", (payload) => {
      const existing = findMessage(payload.messageId, payload.conversationId);
      if (existing) {
        dispatch(
          upsertMessage({
            ...existing,
            userDeletedAt: payload.userDeletedAt,
            content: null,
            gif: null,
            mentions: [],
            metadata: {},
            files: undefined,
          })
        );
      }

      // Agora: and everywhere else its words are held.
      hideEverywhere(payload.messageId, {
        kind: "deleted",
        userDeletedAt: payload.userDeletedAt,
      });
    });

    // ── message:removed ─────────────────────────────────────────────────────
    socket.on("message:removed", (payload) => {
      const existing = findMessage(payload.messageId, payload.conversationId);
      if (existing) {
        dispatch(
          upsertMessage({
            ...existing,
            moderationStatus: "removed" as const,
          })
        );
      }

      // Agora: and everywhere else its words are held.
      hideEverywhere(payload.messageId, { kind: "removed" });
    });

    // ── message:reaction ────────────────────────────────────────────────────
    socket.on("message:reaction", (payload) => {
      // Servers before the conversationId fix omit it from this payload; fall
      // back to the loaded message so the event isn't silently dropped (an
      // undefined conversationId misses the message bucket entirely).
      const conversationId =
        payload.conversationId ??
        findMessage(payload.messageId)?.conversationId;
      if (!conversationId) return;

      dispatch(
        updateReactions({
          conversationId,
          messageId: payload.messageId,
          reactionCounts: payload.reactionCounts,
          userId: payload.userId,
          emoji: payload.emoji,
          delta: payload.delta,
          currentUserId: currentUserIdRef.current ?? "",
        })
      );
    });

    // ── message:grant ───────────────────────────────────────────────────────
    socket.on("message:grant", (payload) => {
      // No conversationId fallback here, unlike message:reaction directly
      // above. That one guards against servers predating the conversationId
      // fix; `message:grant` shipped with the field mandatory from its first
      // release — `emitGrantSocketEvent` reads it off the resolved chat-message
      // target and sets it unconditionally on the single emit site, and the
      // server's own socket typings declare it required across the whole
      // message-scoped family. There is no deployed server that omits it, so a
      // fallback here would be unreachable code hiding a contract, not
      // resilience.
      dispatch(
        updateGrants({
          conversationId: payload.conversationId,
          messageId: payload.messageId,
          grant: payload.grant,
          // The server sends `{ total, count }` only — `viewerTotal` is
          // per-viewer and is derived in the reducer.
          summary: payload.summary,
          currentUserId: currentUserIdRef.current ?? "",
        })
      );
    });

    // ── thread:reply_count ──────────────────────────────────────────────────
    socket.on("thread:reply_count", (payload) => {
      const existing = findMessage(payload.messageId, payload.conversationId);
      if (existing) {
        dispatch(
          upsertMessage({
            ...existing,
            threadReplyCount: payload.threadReplyCount,
          })
        );
      }
    });

    // ── typing:start ────────────────────────────────────────────────────────
    socket.on("typing:start", ({ userId, conversationId }) => {
      // Ignore self-loop (multiple tabs)
      if (userId === currentUserIdRef.current) return;

      // Reset the 5-second auto-timeout for this user
      clearTypingTimer(conversationId, userId);
      if (!typingTimers.current.has(conversationId)) {
        typingTimers.current.set(conversationId, new Map());
      }
      const convMap = typingTimers.current.get(conversationId)!;

      // Add to Redux typing list if not already present
      const currentTyping = Array.from(convMap.keys());
      if (!currentTyping.includes(userId)) {
        dispatch(
          setTypingUsers({
            conversationId,
            userIds: [...currentTyping, userId],
          })
        );
      }

      // Set timeout to auto-remove after 5 seconds without a keep-alive
      const timer = setTimeout(() => {
        removeTypingUser(conversationId, userId);
        typingTimers.current.get(conversationId)?.delete(userId);
      }, 5000);
      convMap.set(userId, timer);
    });

    // ── typing:stop ─────────────────────────────────────────────────────────
    socket.on("typing:stop", ({ userId, conversationId }) => {
      clearTypingTimer(conversationId, userId);
      removeTypingUser(conversationId, userId);
    });

    // ── conversation:updated ────────────────────────────────────────────────
    socket.on("conversation:updated", (patch) => {
      const existing = conversationsRef.current[patch.id]?.data;
      if (existing) {
        dispatch(setConversation({ ...existing, ...patch }));
      }
    });

    // ── conversation:created ────────────────────────────────────────────────
    // The user was added to a brand-new conversation. The server sends a full
    // preview; insert it directly. Defensively fall back to a fetch if a future
    // emitter ever sends only an id.
    socket.on("conversation:created", (preview) => {
      if (preview && typeof preview === "object" && "unreadCount" in preview) {
        dispatch(insertConversationPreview(preview));
      } else {
        const id = (preview as { id?: string } | null)?.id;
        if (id) void fetchAndInsertPreview(id);
      }
      // Agora: someone added to a conversation that already has messages gets unread
      // ones with it, and the insert leaves the totals alone by design.
      scheduleUnreadSummaryRefetch();
    });

    // ── member:left (self) ──────────────────────────────────────────────────
    // When the current user leaves / is removed from a conversation, drop it
    // from the inbox. (ConversationProvider separately handles the open-chat
    // case for the conversation it's scoped to.)
    socket.on("member:left", ({ userId, conversationId }) => {
      if (userId === currentUserIdRef.current) {
        removeAndReconcile(conversationId);
      }
    });

    // ── conversation:deleted (inbox-level) ──────────────────────────────────
    // Remove the row from the inbox even when the user doesn't have it open.
    // ConversationProvider keeps its own handler for the open-chat teardown.
    socket.on("conversation:deleted", ({ conversationId }) => {
      removeAndReconcile(conversationId);
    });

    // ── Cleanup ─────────────────────────────────────────────────────────────
    return () => {
      socket.removeAllListeners();
      socket.disconnect();
      socketRef.current = null;
      setSocketState(null);
      setConnected(false);
      dispatch(setSocketConnected(false));
      refusalRefreshSpent.current = false;
      setConnectionError(null);

      // Clear all pending typing timers
      Array.from(typingTimers.current.values()).forEach((convMap) => {
        Array.from(convMap.values()).forEach((timer) => {
          clearTimeout(timer);
        });
      });
      typingTimers.current.clear();

      // Clear the pending unread-summary debounce and reset reconnect tracking
      if (unreadDebounceRef.current) {
        clearTimeout(unreadDebounceRef.current);
        unreadDebounceRef.current = null;
      }
      hasConnectedRef.current = false;
      recentlyHidden.current.clear();
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, hasToken, locked]);

  // ── Token refresh effect ────────────────────────────────────────────────────
  // When the access token rotates (same socket, new credentials), update socket.auth
  // and force a fresh handshake. Must NOT re-create the socket — that would clear all
  // room memberships. Instead: update auth object, then disconnect().connect().
  useEffect(() => {
    const socket = socketRef.current;
    if (!socket || !accessToken) return;
    if (prevTokenRef.current === accessToken) return;

    prevTokenRef.current = accessToken;
    // socket.auth must be updated BEFORE disconnect().connect() —
    // Socket.io auto-reconnect reuses the original auth object.
    (socket as any).auth = { token: accessToken };
    socket.disconnect().connect();
  }, [accessToken]);

  // ── Reconnect on request (Agora) ────────────────────────────────────────────
  const reconnect = useCallback(() => {
    const socket = socketRef.current;
    if (!socket || socket.connected) return;
    refusalRefreshSpent.current = false;
    setConnectionError(null);
    socket.connect();
  }, []);

  // ── Empty the chat state with the last provider (Agora) ─────────────────────
  useEffect(() => {
    mountedChatProviders += 1;
    return () => {
      mountedChatProviders -= 1;
      if (mountedChatProviders === 0) dispatch(resetChat());
    };
  }, [dispatch]);

  const connectionValue = useMemo(
    // Agora (divergence #16): while locked there is no socket to report an error; say why.
    () => ({
      connected,
      connectionError: locked ? "suspended" : connectionError,
      reconnect,
    }),
    [connected, connectionError, reconnect, locked]
  );

  return (
    <ChatContext.Provider
      value={{
        socket: socketState,
        connected,
        registerActiveConversation,
        unregisterActiveConversation,
      }}
    >
      <ChatConnectionContext.Provider value={connectionValue}>
        {children}
      </ChatConnectionContext.Provider>
    </ChatContext.Provider>
  );
};
