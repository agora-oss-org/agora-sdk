// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — also marks the copy of a reply held in its parent's
// `replies` (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { EntityCommentsTree } from "../interfaces/EntityCommentsTree";

/**
 * Reddit-style deletion: instead of removing the comment from the tree,
 * mark it as user-deleted by clearing content fields and setting userDeletedAt.
 * The comment remains visible as a placeholder so children stay intact.
 */
export function markCommentAsDeletedInTree(
  state: EntityCommentsTree,
  commentId: string
): EntityCommentsTree {
  const entry = state[commentId];
  if (!entry) return state;

  const deleted = {
    ...entry.comment,
    userDeletedAt: new Date().toISOString(),
    content: null,
    gif: null,
    mentions: [],
    userId: null as unknown as string,
    user: undefined,
  };

  const next: EntityCommentsTree = {
    ...state,
    [commentId]: { ...entry, comment: deleted },
  };

  // A reply is held twice: under its own id, and in its parent's `replies`,
  // which is what `useReplies` reads. Mark that copy too, or a deleted reply
  // keeps showing its text.
  const parentId = entry.comment.parentId;
  const parent = parentId ? state[parentId] : undefined;
  if (parentId && parent?.replies[commentId]) {
    next[parentId] = {
      ...parent,
      replies: {
        ...parent.replies,
        [commentId]: { ...deleted, new: parent.replies[commentId].new },
      },
    };
  }

  return next;
}
