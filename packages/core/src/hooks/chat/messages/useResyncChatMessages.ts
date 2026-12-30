// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie. Licensed under the Apache License, Version 2.0.
// See the LICENSE and NOTICE files.
import { useCallback } from "react";
import { useReplykeDispatch } from "../../../store/hooks";
import { reconcileMessages } from "../../../store/slices/chatSlice";
import type { ChatMessage } from "../../../interfaces/models/ChatMessage";
import useFetchManyChatMessages from "./useFetchManyChatMessages";

export interface ResyncChatMessagesProps {
  conversationId: string;
  /** The main stream as it is held now. */
  held: ChatMessage[];
}

const PAGE_SIZE = 100;
/** Past this many pages the held window is replaced by the newest pages, not extended. */
const MAX_PAGES = 10;

/**
 * Reads a conversation's main stream again after a reconnect, from the newest message back
 * to the oldest one held, and reconciles the store with it (`reconcileMessages`). That
 * brings in messages posted meanwhile, and also the edits, deletes and removals whose socket
 * events were missed. Rejects when a read fails; the store is then left as it was.
 *
 * Thread replies are not read again.
 */
function useResyncChatMessages(): (
  props: ResyncChatMessagesProps
) => Promise<void> {
  const dispatch = useReplykeDispatch();
  const fetchMany = useFetchManyChatMessages();

  return useCallback(
    async ({ conversationId, held }: ResyncChatMessagesProps) => {
      const at = (m: ChatMessage) => new Date(m.createdAt).getTime();
      const checkable = held.filter(
        (m) => !m.id.startsWith("temp-") && !m.parentMessageId
      );
      const oldestHeldAt =
        checkable.length > 0 ? Math.min(...checkable.map(at)) : null;

      const fetched: ChatMessage[] = [];
      let before: string | null = null;
      let hasMore = false;
      let reachedOldestHeld = false;

      for (let page = 0; page < MAX_PAGES; page++) {
        const response = await fetchMany({
          conversationId,
          before,
          limit: PAGE_SIZE,
          sort: "desc",
        });
        fetched.push(...response.messages);
        hasMore = Boolean(response.hasMore);

        if (!hasMore || response.messages.length === 0) {
          reachedOldestHeld = true;
          break;
        }
        const oldestInPage = Math.min(...response.messages.map(at));
        if (oldestHeldAt === null || oldestInPage <= oldestHeldAt) {
          reachedOldestHeld = true;
          break;
        }
        before = new Date(oldestInPage).toISOString();
      }

      dispatch(
        reconcileMessages({
          conversationId,
          messages: fetched,
          hasMore,
          heldIds: checkable.map((m) => m.id),
          replace: !reachedOldestHeld,
        })
      );
    },
    [fetchMany, dispatch]
  );
}

export default useResyncChatMessages;
