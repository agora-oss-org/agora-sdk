// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — loadMore sends `include` like page 1 does; exposes
// updateCommentInTree (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Comment, CommentIncludeParam } from "../../interfaces/models/Comment";
import useFetchManyComments from "./useFetchManyComments";
import { CommentsSortByOptions } from "../../interfaces/CommentsSortByOptions";
import { handleError } from "../../utils/handleError";
import { EntityCommentsTree } from "../../interfaces/EntityCommentsTree";
import { addCommentsToTree as addCommentsToTreeHandler } from "../../helpers/addCommentsToTree";
import { removeCommentFromTree as removeCommentFromTreeHandler } from "../../helpers/removeCommentFromTree";
import { markCommentAsDeletedInTree as markCommentAsDeletedInTreeHandler } from "../../helpers/markCommentAsDeletedInTree";
import { updateCommentInTree as updateCommentInTreeHandler } from "../../helpers/updateCommentInTree";
import { SpaceReputationContextParams } from "../../interfaces/SpaceReputation";

export interface UseEntityCommentsProps extends SpaceReputationContextParams {
  entityId: string | undefined | null;
  limit?: number;
  defaultSortBy?: CommentsSortByOptions;
  /** Initial sort direction for `sortBy: "createdAt"`. Defaults to `"desc"`. */
  defaultSortDir?: "asc" | "desc";
  include?: CommentIncludeParam;
}

export interface UseEntityCommentsValues {
  entityCommentsTree: EntityCommentsTree;
  comments: Comment[];
  newComments: Comment[];
  loading: boolean;
  hasMore: boolean;
  sortBy: CommentsSortByOptions | null;
  setSortBy: (newSortBy: CommentsSortByOptions) => void;
  /** Sort direction for `sortBy: "createdAt"`. */
  sortDir: "asc" | "desc";
  setSortDir: (newSortDir: "asc" | "desc") => void;
  loadMore: () => void;
  addCommentsToTree: (
    newComments: Comment[] | undefined,
    newlyAdded?: boolean
  ) => void;
  removeCommentFromTree: ({ commentId }: { commentId: string }) => void;
  markCommentAsDeleted: ({ commentId }: { commentId: string }) => void;
  /** Put an edited comment's new fields into the tree. */
  updateCommentInTree: (comment: Comment) => void;
}

function useEntityComments(
  props: UseEntityCommentsProps
): UseEntityCommentsValues {
  const {
    entityId,
    limit = 10,
    defaultSortBy = "createdAt",
    defaultSortDir = "desc",
    include,
    spaceReputation,
    spaceReputationId,
    spaceReputationDescendants,
  } = props;

  // Forwarded to the leaf fetcher, which flattens it via
  // buildSpaceReputationParams before it reaches the serializer.
  const reputation = { spaceReputation, spaceReputationId, spaceReputationDescendants };
  const reputationKey = JSON.stringify(reputation);

  const fetchManyComments = useFetchManyComments();

  const loading = useRef(true);
  const [loadingState, setLoadingState] = useState(true); // required to trigger rerenders

  const hasMore = useRef(true);
  const [hasMoreState, setHasMoreState] = useState(true); // required to trigger rerenders

  const [sortBy, setSortBy] = useState<CommentsSortByOptions>(defaultSortBy);
  const [sortDir, setSortDir] = useState<"asc" | "desc">(defaultSortDir);
  const [page, setPage] = useState(1);

  const [entityCommentsTree, setEntityCommentsTree] =
    useState<EntityCommentsTree>({});

  const { comments, newComments } = useMemo(() => {
    const allRootComments = Object.values(entityCommentsTree).filter(
      (item) => !item.comment.parentId
    );

    const comments = allRootComments
      .filter((entry) => !entry.new)
      .map((entry) => entry.comment);

    const newComments = allRootComments
      .filter((entry) => !!entry.new)
      .map((entry) => entry.comment)
      .sort(
        (a, b) =>
          new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime()
      );

    return { comments, newComments };
  }, [entityCommentsTree]);

  const addCommentsToTree = (
    newComments: Comment[] | undefined,
    newlyAdded?: boolean
  ) => {
    addCommentsToTreeHandler(setEntityCommentsTree, newComments, newlyAdded);
  };

  const removeCommentFromTree = useCallback(
    ({ commentId }: { commentId: string }) => {
      setEntityCommentsTree!((prevTree) =>
        removeCommentFromTreeHandler(prevTree, commentId)
      );
    },
    [setEntityCommentsTree]
  );

  const markCommentAsDeleted = useCallback(
    ({ commentId }: { commentId: string }) => {
      setEntityCommentsTree((prevTree) =>
        markCommentAsDeletedInTreeHandler(prevTree, commentId)
      );
    },
    [setEntityCommentsTree]
  );

  const updateCommentInTree = useCallback((comment: Comment) => {
    setEntityCommentsTree((prevTree) =>
      updateCommentInTreeHandler(prevTree, comment)
    );
  }, []);

  const resetComments = useCallback(async () => {
    if (!entityId) {
      return;
    }

    try {
      loading.current = true;
      setLoadingState(true);

      hasMore.current = true;
      setHasMoreState(true);

      setEntityCommentsTree({});
      setPage(1);

      const response = await fetchManyComments({
        entityId,
        page: 1,
        sortBy,
        sortDir,
        limit,
        include,
        ...reputation,
      });

      if (response) {
        const { data: newComments, pagination } = response;
        addCommentsToTree(newComments);
        hasMore.current = pagination.hasMore;
        setHasMoreState(pagination.hasMore);
      }
    } catch (err) {
      handleError(err, "Failed to reset entity comments:");
    } finally {
      loading.current = false;
      setLoadingState(false);
    }
  }, [fetchManyComments, limit, sortBy, sortDir, entityId, include, reputationKey]); // eslint-disable-line react-hooks/exhaustive-deps

  const loadMore = () => {
    if (loading.current || !hasMore.current) return;
    setPage((prevPage) => {
      return prevPage + 1;
    });
  };

  useEffect(() => {
    resetComments();
  }, [resetComments]);

  // useEffect to get a new batch of comments
  useEffect(() => {
    const loadMoreComments = async () => {
      if (!entityId) {
        return;
      }

      try {
        loading.current = true;
        setLoadingState(true);

        const response = await fetchManyComments({
          entityId,
          page,
          sortBy,
          sortDir,
          limit,
          // Page 1 asks for it; without it here, comments from page 2 on
          // arrive with no author.
          include,
          ...reputation,
        });

        if (response) {
          const { data: newComments, pagination } = response;
          addCommentsToTree(newComments);
          hasMore.current = pagination.hasMore;
          setHasMoreState(pagination.hasMore);
        }
      } catch (err) {
        handleError(err, "Loading more comments failed:");
      } finally {
        loading.current = false;
        setLoadingState(false);
      }
    };

    // We only load more if th page changed
    if (page > 1 && hasMore.current && !loading.current) {
      loadMoreComments();
    }
  }, [page]);

  return {
    entityCommentsTree,
    comments,
    newComments,
    loading: loadingState, // we use the state to trigger renders
    hasMore: hasMoreState,
    sortBy,
    setSortBy,
    sortDir,
    setSortDir,
    loadMore,
    addCommentsToTree,
    removeCommentFromTree,
    markCommentAsDeleted,
    updateCommentInTree,
  };
}

export default useEntityComments;
