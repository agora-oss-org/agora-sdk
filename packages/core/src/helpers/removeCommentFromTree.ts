// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — no longer throws for a comment, or a parent, that is
// not in the tree (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { EntityCommentsTree } from "../interfaces/EntityCommentsTree";

export function removeCommentFromTree(
  state: EntityCommentsTree,
  commentId: string
): EntityCommentsTree {
  const comment = state[commentId];
  // Already gone (removed twice, or never added): nothing to do.
  if (!comment) return state;
  const newState = { ...state };

  // Remove the comment itself
  delete newState[commentId];

  // Remove the comment from its parent’s replies
  if (comment.comment?.parentId) {
    const parent = newState[comment.comment.parentId];
    // The parent can be gone already when a whole thread is being removed.
    if (parent) {
      const { [commentId]: _, ...remainingReplies } = parent.replies;
      newState[comment.comment.parentId] = {
        ...parent,
        replies: remainingReplies,
      };
    }
  }

  // Recursively remove all replies
  Object.keys(comment.replies).forEach((replyId) => {
    delete newState[replyId];
  });

  return newState;
}
