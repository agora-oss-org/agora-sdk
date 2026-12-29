// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — sends the entity's id with every reply fetch, runs
// its hooks before the early return, retries a failed page, and adds hasMore / loadMore
// (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { Dispatch, SetStateAction, useCallback, useEffect, useRef, useState } from "react";
import { Comment } from "../../interfaces/models/Comment";
import { handleError } from "../../utils/handleError";
import useCommentSection from "./useCommentSection";
import useFetchManyComments from "./useFetchManyComments";
import { CommentsSortByOptions } from "../../interfaces/CommentsSortByOptions";
import { isUUID } from "../../utils/isUUID";

export interface UseRepliesProps {
  commentId: string;
  sortBy: CommentsSortByOptions;
  /** Sort direction for `sortBy: "createdAt"`. Defaults to `"desc"`. */
  sortDir?: "asc" | "desc";
}

export interface UseRepliesValues {
  replies: (Comment & { new: boolean })[];
  newReplies: (Comment & { new: boolean })[];
  loading: boolean;
  /**
   * The last page asked for. It starts at 0, which means nothing has been
   * fetched: replies load only once `loadMore()` (or `setPage(1)`) is called.
   */
  page: number;
  setPage: Dispatch<SetStateAction<number>>;
  /**
   * Whether the server has replies this hook has not loaded. Before the first
   * fetch it is the comment's own `repliesCount > 0`; after, the server's answer.
   */
  hasMore: boolean;
  /** Load the next page of replies (the first, when none is loaded). */
  loadMore: () => void;
}

const PAGE_SIZE = 5;

function useReplies({ commentId, sortBy, sortDir }: UseRepliesProps): UseRepliesValues {
  const fetchManyComments = useFetchManyComments();
  const { addCommentsToTree, entityCommentsTree, entity } = useCommentSection();

  const [page, setPage] = useState(0);
  const [loadingState, setLoadingState] = useState(false);
  const [serverHasMore, setServerHasMore] = useState<boolean | null>(null);
  // The last page that loaded. A page that fails steps `page` back, and this
  // keeps that step from fetching the page before it again.
  const loadedPage = useRef(0);
  const loading = useRef(false);

  // The server requires the entity's id on every comment listing; `parentId`
  // alone is refused with 400 `comments/missing-entity-id`.
  const entityId = entity?.id;

  const commentData = entityCommentsTree?.[commentId];
  const present = !!commentData;
  const wasPresent = useRef(present);

  // Every hook runs before the "comment not in the tree" return below: a comment
  // absent on one render and present on the next must not change the hook count.
  useEffect(() => {
    // A thread that outlives a tree reset (the highlighted thread renders from
    // state, not from the tree) refetches its page when its node is re-added.
    const reappeared = present && !wasPresent.current;
    wasPresent.current = present;

    if (page <= loadedPage.current && !(reappeared && page > 0)) {
      loadedPage.current = page;
      return;
    }
    // No node, no fetch: fetched replies would be dropped anyway, since
    // addCommentsToTree skips replies whose parent isn't in the tree.
    if (!present) return;
    // Not a real comment yet (an optimistic temp id), or no entity to ask about.
    if (!commentId || !isUUID(commentId) || !entityId) return;

    const loadReplies = async () => {
      try {
        loading.current = true;
        setLoadingState(true);

        const response = await fetchManyComments({
          entityId,
          parentId: commentId,
          page,
          sortBy,
          sortDir,
          limit: PAGE_SIZE,
          include: "user", // Always include user for replies display
        });

        if (response) {
          addCommentsToTree?.(response.data);
          setServerHasMore(!!response.pagination?.hasMore);
        }
        loadedPage.current = page;
      } catch (err: unknown) {
        handleError(err, "Failed to fetch replies: ");
        // Step back, so the next loadMore() asks for this page again instead of
        // skipping it.
        setPage((current) => (current === page ? page - 1 : current));
      } finally {
        loading.current = false;
        setLoadingState(false);
      }
    };

    loadReplies();
  }, [page, present]); // eslint-disable-line react-hooks/exhaustive-deps

  const hasMore = serverHasMore ?? (commentData?.comment.repliesCount ?? 0) > 0;

  const loadMore = useCallback(() => {
    if (loading.current || !hasMore) return;
    setPage(loadedPage.current + 1);
  }, [hasMore]);

  if (!commentData) {
    // Not in the tree (yet), or no CommentSectionProvider above.
    return {
      replies: [],
      newReplies: [],
      loading: loadingState,
      page,
      setPage,
      hasMore: false,
      loadMore,
    };
  }

  const allReplies = commentData.replies;
  const replies = Object.values(allReplies).filter((reply) => !reply.new);

  const newReplies = Object.values(allReplies)
    .filter((reply) => !!reply.new)
    .sort(
      (a, b) =>
        new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
    );

  return {
    replies,
    newReplies,
    loading: loadingState,
    page,
    setPage,
    hasMore,
    loadMore,
  };
}

export default useReplies;
