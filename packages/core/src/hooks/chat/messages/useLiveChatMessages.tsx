// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — reports a failed first page (loadFailed,
// errorStatus) and adds refetch (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback, useEffect, useRef, useState } from "react";
import { useReplykeDispatch, useReplykeSelector } from "../../../store/hooks";
import {
  selectMessages,
  selectMessagesLoading,
  selectMessagesHasMore,
  selectThreadReplies,
  selectThreadLoading,
  selectThreadHasMore,
  upsertMessage,
  setMessagesLoading,
  setMessagesHasMore,
  setThreadReplies,
  setThreadLoading,
} from "../../../store/slices/chatSlice";
import { ChatMessage } from "../../../interfaces/models/ChatMessage";
import useProject from "../../projects/useProject";
import { handleError } from "../../../utils/handleError";
import useFetchManyChatMessages from "./useFetchManyChatMessages";

export interface UseLiveChatMessagesProps {
  conversationId: string;
  parentId?: string | null;
  limit?: number;
  includeFiles?: boolean;
  /**
   * When `true`, each message carries its `grants` reputation-grant summary.
   * Needed for grants to survive a reload or a scroll into history — the
   * `message:grant` socket event only covers grants issued while the
   * conversation is open.
   */
  includeGrants?: boolean;
}

export interface UseLiveChatMessagesValues {
  messages: ChatMessage[];
  loading: boolean;
  hasMore: boolean;
  loadOlder: () => Promise<void>;
  /** Agora: true when the first page failed to load. False while loading and after a success. */
  loadFailed: boolean;
  /** Agora: the HTTP status of that failure, or null (no failure, or no response at all). */
  errorStatus: number | null;
  /** Agora: load the first page again. Never rejects; read `loadFailed` after. */
  refetch: () => Promise<void>;
}

/**
 * Live, store-backed view of a conversation's messages. Reads from the shared
 * Redux bucket that `ChatProvider` keeps in sync via socket events, so new
 * messages, edits, reactions and reply-count changes appear in real time, and
 * state is shared with `useSendMessage` (optimistic inserts), unread tracking
 * and reconnect catch-up.
 *
 * This is the canonical conversation surface. For a read-only / filtered query
 * that should NOT be polluted by live traffic, use
 * `useFetchManyChatMessagesWrapper` instead.
 */
function useLiveChatMessages({
  conversationId,
  parentId,
  limit = 50,
  includeFiles,
  includeGrants,
}: UseLiveChatMessagesProps): UseLiveChatMessagesValues {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();
  const fetchMany = useFetchManyChatMessages();

  const isThread = Boolean(parentId);

  // Agora: how the latest first-page load failed, if it did.
  const [loadFailure, setLoadFailure] = useState<{ status: number | null } | null>(null);
  const latestFirstLoad = useRef(0);

  // Read from the correct Redux bucket
  const mainMessages = useReplykeSelector(selectMessages(conversationId));
  const mainLoading = useReplykeSelector(selectMessagesLoading(conversationId));
  const mainHasMore = useReplykeSelector(selectMessagesHasMore(conversationId));

  const threadMessages = useReplykeSelector(
    selectThreadReplies(parentId ?? "")
  );
  const threadLoading = useReplykeSelector(selectThreadLoading(parentId ?? ""));
  const threadHasMore = useReplykeSelector(
    selectThreadHasMore(parentId ?? "")
  );

  const messages = isThread ? threadMessages : mainMessages;
  const loading = isThread ? threadLoading : mainLoading;
  const hasMore = isThread ? threadHasMore : mainHasMore;

  // Keep fresh refs to message arrays so loadOlder can read cursors without
  // closing over stale state
  const mainMessagesRef = useRef(mainMessages);
  mainMessagesRef.current = mainMessages;
  const threadMessagesRef = useRef(threadMessages);
  threadMessagesRef.current = threadMessages;

  // Fetch a page of messages.
  // `before` is an ISO 8601 timestamp — the server queries messages created
  // before this point in time (not a UUID cursor).
  const fetchPage = useCallback(
    async (before: string | null): Promise<{ status: number | null } | null> => {
      if (!projectId || !conversationId) return null;

      try {
        const { messages: items, hasMore: more } = await fetchMany({
          conversationId,
          parentId,
          before,
          limit,
          sort: isThread ? "asc" : "desc",
          includeFiles,
          includeGrants,
        });

        if (isThread) {
          // Thread replies come back ASC — dispatch as-is
          dispatch(
            setThreadReplies({
              parentMessageId: parentId!,
              messages: items,
              hasMore: more,
            })
          );
        } else {
          // Main stream comes back DESC (newest first for cursor efficiency).
          // Redux stores messages ASC — reverse before dispatching.
          const ascending = [...items].reverse();
          ascending.forEach((msg) => dispatch(upsertMessage(msg)));
          dispatch(setMessagesHasMore({ conversationId, hasMore: more }));
        }
        return null;
      } catch (err) {
        handleError(err, "Failed to load messages");
        return { status: (err as any)?.response?.status ?? null };
      }
    },
    [projectId, conversationId, parentId, isThread, limit, includeFiles, includeGrants, fetchMany, dispatch]
  );

  // Initial fetch on mount
  const initialFetch = useCallback(async () => {
    if (!projectId || !conversationId) return;
    const request = ++latestFirstLoad.current;
    setLoadFailure(null);

    if (isThread) {
      dispatch(setThreadLoading({ parentMessageId: parentId!, loading: true }));
    } else {
      dispatch(setMessagesLoading({ conversationId, loading: true }));
    }

    const failure = await fetchPage(null);
    if (request === latestFirstLoad.current) setLoadFailure(failure);

    if (isThread) {
      dispatch(setThreadLoading({ parentMessageId: parentId!, loading: false }));
    } else {
      dispatch(setMessagesLoading({ conversationId, loading: false }));
    }
  }, [projectId, conversationId, parentId, isThread, fetchPage, dispatch]);

  useEffect(() => {
    if (!projectId || !conversationId) return;

    initialFetch();
    // Re-runs on the conversation/thread identity AND on the two include
    // flags, which change what a message row CONTAINS: flipping `includeGrants`
    // (or `includeFiles`) on a mounted hook has to refetch, or the caller has
    // toggled a prop that silently does nothing until the conversation changes.
    //
    // `fetchPage` (and `initialFetch`, which wraps it) is deliberately left out
    // even though it is called here. It is
    // a `useCallback` over exactly these deps plus `fetchMany`/`dispatch`, so
    // listing it would add nothing but the risk of a refetch loop if either of
    // those two ever stops being stable. The two flags are primitives, so no
    // re-render can re-arm this effect on identity alone.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, conversationId, parentId, includeFiles, includeGrants]);

  // Load more messages:
  // - Main stream: fetch older messages using `before` cursor (oldest loaded createdAt)
  // - Thread: fetch newer replies using `after` cursor (newest loaded createdAt), append
  const loadOlder = useCallback(async () => {
    if (loading || !hasMore) return;

    if (isThread) {
      const currentItems = threadMessagesRef.current;
      const newest = currentItems[currentItems.length - 1];
      if (!newest || !parentId || !projectId || !conversationId) return;

      const after = new Date(newest.createdAt).toISOString();
      dispatch(setThreadLoading({ parentMessageId: parentId, loading: true }));
      try {
        const { messages: newItems, hasMore: more } = await fetchMany({
          conversationId,
          parentId,
          after,
          limit,
          sort: "asc",
          includeFiles,
          includeGrants,
        });
        dispatch(
          setThreadReplies({
            parentMessageId: parentId,
            messages: [...currentItems, ...newItems],
            hasMore: more,
          })
        );
      } catch (err) {
        handleError(err, "Failed to load more thread replies");
      } finally {
        dispatch(setThreadLoading({ parentMessageId: parentId, loading: false }));
      }
      return;
    }

    const oldest = mainMessagesRef.current[0];
    if (!oldest) return;

    const before = new Date(oldest.createdAt).toISOString();
    dispatch(setMessagesLoading({ conversationId, loading: true }));
    await fetchPage(before);
    dispatch(setMessagesLoading({ conversationId, loading: false }));
  }, [loading, hasMore, isThread, parentId, projectId, conversationId, limit, includeFiles, includeGrants, fetchMany, dispatch, fetchPage]);

  return {
    messages,
    loading,
    hasMore,
    loadOlder,
    loadFailed: loadFailure !== null,
    errorStatus: loadFailure?.status ?? null,
    refetch: initialFetch,
  };
}

export default useLiveChatMessages;
