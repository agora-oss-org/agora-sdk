// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — createGroup inserts the new group through
// insertConversationPreview, so it is not listed twice (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback, useEffect, useRef } from "react";
import { useReplykeDispatch, useReplykeSelector } from "../../../store/hooks";
import {
  selectConversationList,
  selectConversationListHasMore,
  selectConversationListLoading,
  selectSocketConnected,
  setConversationList,
  insertConversationPreview,
  setConversationListLoading,
  setConversationListHasMore,
} from "../../../store/slices/chatSlice";
import { ConversationPreview } from "../../../interfaces/models/Conversation";
import useAxiosPrivate from "../../../config/useAxiosPrivate";
import useProject from "../../projects/useProject";
import { handleError } from "../../../utils/handleError";

export interface UseConversationsProps {
  types?: ("direct" | "group" | "space")[];
}

export interface UseConversationsValues {
  conversations: ConversationPreview[];
  loading: boolean;
  hasMore: boolean;
  loadMore: () => Promise<void>;
  refresh: () => Promise<void>;
  createGroup: (params: {
    name?: string;
    metadata?: Record<string, unknown>;
    // Initial members to add at creation time (the server creates their member
    // rows in the same transaction). The creator is added as admin automatically
    // and is de-duplicated server-side if present here.
    memberIds?: string[];
  }) => Promise<ConversationPreview>;
}

// Two-cursor state derived from the last item returned by the server.
// The server does NOT return a cursor field; we compute it from the response.
interface CursorState {
  cursor: string | null; // last item's lastMessageAt (ISO string)
  cursorCreatedAt: string | null; // last item's createdAt (ISO string)
}

function useConversations({
  types,
}: UseConversationsProps = {}): UseConversationsValues {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();
  const axios = useAxiosPrivate();

  const conversations = useReplykeSelector(selectConversationList);
  const loading = useReplykeSelector(selectConversationListLoading);
  const hasMore = useReplykeSelector(selectConversationListHasMore);
  const socketConnected = useReplykeSelector(selectSocketConnected);

  const typesKey = types ? [...types].sort().join(",") : "";

  // Keep fresh refs to avoid stale closures in useCallback
  const conversationsRef = useRef(conversations);
  conversationsRef.current = conversations;

  // Local two-cursor ref — NOT stored in Redux to avoid schema changes
  const cursorRef = useRef<CursorState>({ cursor: null, cursorCreatedAt: null });

  const fetchPage = useCallback(
    async (cursors: CursorState | null, isRefresh: boolean) => {
      if (!projectId) return;

      dispatch(setConversationListLoading(true));
      try {
        const params: Record<string, string> = { limit: "20" };
        if (types && types.length > 0) params.types = types.join(",");
        if (cursors?.cursor) params.cursor = cursors.cursor;
        if (cursors?.cursorCreatedAt) params.cursorCreatedAt = cursors.cursorCreatedAt;

        const response = await axios.get(`/${projectId}/chat/conversations`, {
          params,
        });

        const { conversations: items, hasMore: more } = response.data as {
          conversations: ConversationPreview[];
          hasMore: boolean;
        };

        // Derive the next cursor from the last item in the response
        if (items.length > 0) {
          const last = items[items.length - 1];
          cursorRef.current = {
            cursor: last.lastMessageAt ? new Date(last.lastMessageAt).toISOString() : null,
            cursorCreatedAt: new Date(last.createdAt).toISOString(),
          };
        } else if (isRefresh) {
          cursorRef.current = { cursor: null, cursorCreatedAt: null };
        }

        if (isRefresh) {
          dispatch(setConversationList(items));
        } else {
          // Append to existing list, deduplicating by id
          const current = conversationsRef.current;
          dispatch(
            setConversationList(
              current.concat(
                items.filter((item) => !current.some((c) => c.id === item.id))
              )
            )
          );
        }
        dispatch(setConversationListHasMore(more));
      } catch (err) {
        handleError(err, "Failed to load conversations");
      } finally {
        dispatch(setConversationListLoading(false));
      }
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [projectId, typesKey]
  );

  // Initial fetch on mount (or when types/projectId changes)
  useEffect(() => {
    if (!projectId) return;
    cursorRef.current = { cursor: null, cursorCreatedAt: null };
    fetchPage(null, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [projectId, typesKey]);

  const loadMore = useCallback(async () => {
    if (loading || !hasMore) return;
    await fetchPage(cursorRef.current, false);
  }, [loading, hasMore, fetchPage]);

  const refresh = useCallback(async () => {
    cursorRef.current = { cursor: null, cursorCreatedAt: null };
    await fetchPage(null, true);
  }, [fetchPage]);

  // Reconnect reconciliation: when the socket transitions disconnected → connected,
  // reload the first page (respecting `types`) so the inbox self-heals any order /
  // membership / unread drift from events missed while offline. Deep pagination
  // resets to the first page — acceptable per the PRD's "self-heal" contract.
  // The *first* connect is skipped (the mount effect already loaded page 1), and
  // we only react to real connected-state changes — not `refresh` identity churn
  // when `types` changes.
  const prevConnectedRef = useRef(socketConnected);
  const hasConnectedOnceRef = useRef(false);
  useEffect(() => {
    const prev = prevConnectedRef.current;
    if (prev === socketConnected) return;
    prevConnectedRef.current = socketConnected;

    if (socketConnected) {
      if (hasConnectedOnceRef.current) {
        refresh();
      }
      hasConnectedOnceRef.current = true;
    }
  }, [socketConnected, refresh]);

  const createGroup = useCallback(
    async (params: {
      name?: string;
      metadata?: Record<string, unknown>;
      memberIds?: string[];
    }): Promise<ConversationPreview> => {
      if (!projectId) throw new Error("No project ID");

      const response = await axios.post(
        `/${projectId}/chat/conversations`,
        { type: "group", ...params }
      );

      const conversation = response.data as ConversationPreview;

      // Agora: through the same reducer as the `conversation:created` event, which may
      // arrive before this answer. Prepending here listed the group twice in that case.
      dispatch(insertConversationPreview(conversation));

      return conversation;
    },
    [projectId, axios, dispatch]
  );

  return { conversations, loading, hasMore, loadMore, refresh, createGroup };
}

export default useConversations;
