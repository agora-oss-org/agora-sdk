// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — read marks can follow the reader (autoMarkRead,
// markRead); a reconnect reads the loaded messages again and retries; losing access is
// reported (onLeft); the member list can be left unread (loadMembers) (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import React, {
  createContext,
  ReactNode,
  useCallback,
  useContext,
  useEffect,
  useRef,
} from "react";
import { useChatContext } from "./chat-context";
import { useReplykeDispatch, useReplykeSelector } from "../store/hooks";
import { selectNewestMessageId } from "../store/slices/chatSlice";
import useConversationData, {
  UseConversationDataValues,
} from "../hooks/chat/useConversationData";
import useMarkConversationAsRead from "../hooks/chat/useMarkConversationAsRead";
import useProject from "../hooks/projects/useProject";
import { clearUnread } from "../store/slices/chatSlice";
import { selectUser } from "../store/slices/userSlice";
import { selectUser as selectAuthUser } from "../store/slices/authSlice";
import useResyncChatMessages from "../hooks/chat/messages/useResyncChatMessages";
import type { ChatMessage } from "../interfaces/models/ChatMessage";
import type { ConversationMember } from "../interfaces/models/ConversationMember";
import { handleError } from "../utils/handleError";

// ─── Context shape ────────────────────────────────────────────────────────────

export interface ConversationContextValue extends UseConversationDataValues {
  conversationId: string;
  /**
   * Agora: mark the conversation read up to `messageId`, or up to the newest confirmed
   * message when none is given. One request per message; a second call for the same message
   * sends nothing. With `autoMarkRead={false}` call it when the newest message is on screen.
   */
  markRead: (messageId?: string) => Promise<void>;
}

/** Agora: waits before a failed reconnect read is tried again, in milliseconds. */
const RESYNC_RETRY_DELAYS = [2_000, 8_000, 30_000];

export const ConversationContext = createContext<
  Partial<ConversationContextValue>
>({});

export function useConversationContext(): Partial<ConversationContextValue> {
  return useContext(ConversationContext);
}

// ─── Provider ────────────────────────────────────────────────────────────────

export interface ConversationProviderProps {
  conversationId: string;
  /** Called when the conversation is deleted by an admin */
  onDeleted?: () => void;
  /**
   * Agora: called when the signed-in user is no longer in the conversation: a `member:left`
   * about them, or a 403 on the read after a reconnect.
   */
  onLeft?: () => void;
  /**
   * Agora: `false` stops the provider marking the conversation read by itself; the client
   * calls `markRead()` when the reader has seen the newest message. The unread count then
   * also keeps counting while the provider is mounted. Default `true`.
   */
  autoMarkRead?: boolean;
  /** Agora: `false` skips reading the member list; `members` stays empty. Default `true`. */
  loadMembers?: boolean;
  children: ReactNode;
}

export const ConversationProvider: React.FC<ConversationProviderProps> = ({
  conversationId,
  onDeleted,
  onLeft,
  autoMarkRead = true,
  loadMembers = true,
  children,
}) => {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();
  const resync = useResyncChatMessages();

  const user = useReplykeSelector(selectUser);
  const authUser = useReplykeSelector(selectAuthUser);
  const currentUserId = (user || authUser)?.id ?? null;

  // Agora: the latest callbacks, for handlers that outlive a render.
  const onDeletedRef = useRef(onDeleted);
  onDeletedRef.current = onDeleted;
  const onLeftRef = useRef(onLeft);
  onLeftRef.current = onLeft;

  const { socket, registerActiveConversation, unregisterActiveConversation } =
    useChatContext();

  // Read the newest message id from Redux for reconnect catch-up
  const newestMessageId = useReplykeSelector(
    selectNewestMessageId(conversationId),
  );
  // Agora: set while rendering, so a child's effect that calls markRead() reads the new id.
  const newestMessageIdRef = useRef(newestMessageId);
  newestMessageIdRef.current = newestMessageId;

  const mark = useMarkConversationAsRead({ conversationId });

  // Keep a ref to the messages state so socket handlers can find latest messages
  const messagesRef = useRef<ChatMessage[]>([]);
  const reduxMessages = useReplykeSelector(
    (state: any) => state.replyke.chat.messages[conversationId]?.items ?? [],
  );
  useEffect(() => {
    messagesRef.current = reduxMessages;
  }, [reduxMessages]);

  // ── Conversation data (messages, send, members, etc.) ─────────────────────
  // Called before the socket effects so upsertMember / removeMemberLocally are
  // available as stable callbacks in the member event handlers below.
  const data = useConversationData({ conversationId, loadMembers });

  // ── Room join / leave ──────────────────────────────────────────────────────
  useEffect(() => {
    if (!socket || !conversationId) return;

    const room = conversationId;

    // Register this conversation as active (suppresses unread increments in ChatProvider)
    // Agora: not when read marks follow the reader, who may not be looking.
    if (autoMarkRead) registerActiveConversation(room);

    // Join the Socket.io room
    socket.emit("join:conversation", { conversationId });

    return () => {
      socket.emit("leave:conversation", { conversationId });
      unregisterActiveConversation(room);
    };
  }, [
    socket,
    conversationId,
    registerActiveConversation,
    unregisterActiveConversation,
    autoMarkRead,
  ]);

  // ── Mark read ──────────────────────────────────────────────────────────────
  // Opening the conversation clears its unread badge immediately, without
  // waiting for messages to load or the socket to connect.
  useEffect(() => {
    if (!conversationId || !autoMarkRead) return;
    dispatch(clearUnread(conversationId));
  }, [conversationId, dispatch, autoMarkRead]);

  // The server read position follows the newest loaded message. One rule covers
  // the initial fetch (cold or cached), live messages, confirmed sends and
  // reconnect catch-up. newestMessageId never points at an optimistic `temp-`
  // message, and loading older pages doesn't change it. Wait for projectId so
  // a no-op mark isn't recorded as sent.
  const lastMarkedRef = useRef<{ conversationId: string; messageId: string } | null>(null);
  useEffect(() => {
    if (!autoMarkRead) return;
    if (!projectId || !conversationId || !newestMessageId) return;
    const last = lastMarkedRef.current;
    if (last?.conversationId === conversationId && last.messageId === newestMessageId) {
      return;
    }
    lastMarkedRef.current = { conversationId, messageId: newestMessageId };
    mark({ messageId: newestMessageId });
  }, [projectId, conversationId, newestMessageId, mark, autoMarkRead]);

  const markRead = useCallback(
    async (messageId?: string) => {
      const target = messageId ?? newestMessageIdRef.current;
      if (!projectId || !conversationId || !target) return;
      if (target.startsWith("temp-")) return;
      const last = lastMarkedRef.current;
      if (last?.conversationId === conversationId && last.messageId === target) {
        return;
      }
      lastMarkedRef.current = { conversationId, messageId: target };
      await mark({ messageId: target });
    },
    [projectId, conversationId, mark],
  );

  // ── Reconnect read ─────────────────────────────────────────────────────────
  // Agora: read the loaded messages again, so edits, deletes and removals missed while
  // the socket was down are made up for along with new messages. A failed read is tried
  // again. A 404 means the conversation was deleted and a 403 that the reader is no longer
  // in it, both learned late.
  const resyncRun = useRef(0);
  const resyncTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const stopResync = useCallback(() => {
    resyncRun.current += 1;
    if (resyncTimer.current) clearTimeout(resyncTimer.current);
    resyncTimer.current = null;
  }, []);

  const closeConversation = useCallback(
    (reason: "deleted" | "left") => {
      stopResync();
      socket?.emit("leave:conversation", { conversationId });
      unregisterActiveConversation(conversationId);
      if (reason === "deleted") onDeletedRef.current?.();
      else onLeftRef.current?.();
    },
    [socket, conversationId, unregisterActiveConversation, stopResync],
  );

  const runResync = useCallback(async () => {
    if (!projectId || !conversationId) return;
    stopResync();
    const run = resyncRun.current;

    const attempt = async (tries: number): Promise<void> => {
      try {
        await resync({ conversationId, held: messagesRef.current });
      } catch (err) {
        if (run !== resyncRun.current) return;
        const status = (err as any)?.response?.status;
        if (status === 404) return closeConversation("deleted");
        if (status === 403) return closeConversation("left");
        handleError(err, "Failed to fetch missed messages");
        const delay = RESYNC_RETRY_DELAYS[tries];
        if (delay === undefined) return;
        resyncTimer.current = setTimeout(() => {
          resyncTimer.current = null;
          if (run === resyncRun.current) void attempt(tries + 1);
        }, delay);
      }
    };

    await attempt(0);
  }, [projectId, conversationId, resync, stopResync, closeConversation]);

  useEffect(() => stopResync, [conversationId, stopResync]);

  // ── Reconnect handler ──────────────────────────────────────────────────────
  // On reconnects (not the initial connect), re-join the room and catch up on
  // messages that arrived during the disconnection window.
  useEffect(() => {
    if (!socket || !conversationId) return;

    // Track whether the initial connect has been observed so we can distinguish
    // it from subsequent reconnects (socket.on("connect") fires on both).
    const hasConnectedOnceRef = { current: socket.connected };

    const handleConnect = async () => {
      if (!hasConnectedOnceRef.current) {
        // Initial connect — the mount effect already joined the room.
        hasConnectedOnceRef.current = true;
        return;
      }

      // True reconnect: re-join the room and catch up on missed messages.
      socket.emit("join:conversation", { conversationId });
      await runResync();
    };

    socket.on("connect", handleConnect);
    return () => {
      socket.off("connect", handleConnect);
    };
  }, [socket, conversationId, runResync]);

  // ── conversation:deleted ───────────────────────────────────────────────────
  useEffect(() => {
    if (!socket || !conversationId) return;

    const handleDeleted = ({
      conversationId: deletedId,
    }: {
      conversationId: string;
    }) => {
      if (deletedId !== conversationId) return;
      socket.emit("leave:conversation", { conversationId });
      unregisterActiveConversation(conversationId);
      onDeleted?.();
    };

    socket.on("conversation:deleted", handleDeleted);
    return () => {
      socket.off("conversation:deleted", handleDeleted);
    };
  }, [socket, conversationId, unregisterActiveConversation, onDeleted]);

  // ── Member join / leave ────────────────────────────────────────────────────
  // Update local members state when the server broadcasts member changes.
  useEffect(() => {
    if (!socket || !conversationId) return;

    const handleMemberJoined = (payload: {
      conversationId: string;
      member: ConversationMember;
    }) => {
      if (payload.conversationId !== conversationId) return;
      if (!loadMembers) return;
      data.upsertMember(payload.member);
    };

    const handleMemberLeft = (payload: {
      conversationId: string;
      userId: string;
    }) => {
      if (payload.conversationId !== conversationId) return;
      if (currentUserId && payload.userId === currentUserId) {
        closeConversation("left");
        return;
      }
      data.removeMemberLocally({ userId: payload.userId });
    };

    socket.on("member:joined", handleMemberJoined);
    socket.on("member:left", handleMemberLeft);
    return () => {
      socket.off("member:joined", handleMemberJoined);
      socket.off("member:left", handleMemberLeft);
    };
  }, [socket, conversationId, data.upsertMember, data.removeMemberLocally, loadMembers, currentUserId, closeConversation]);

  return (
    <ConversationContext.Provider value={{ ...data, conversationId, markRead }}>
      {children}
    </ConversationContext.Provider>
  );
};
