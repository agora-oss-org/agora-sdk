// New in the Agora fork: no upstream @replyke/core counterpart (divergence #9).
// Copyright 2026 Jenova Marie.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { Comment } from "../interfaces/models/Comment";
import { EntityCommentsTree } from "../interfaces/EntityCommentsTree";

/**
 * Put an edited comment's new fields into the tree, in both places a comment
 * is held: under its own id, and (for a reply) in its parent's `replies`,
 * which is what `useReplies` reads.
 *
 * The server's answer to an update carries no `user` and no `userReaction`,
 * so those are kept from the comment already in the tree. Its replies and its
 * `new` flag are untouched.
 */
export function updateCommentInTree(
  state: EntityCommentsTree,
  updated: Comment
): EntityCommentsTree {
  const entry = state[updated.id];
  if (!entry) return state;

  const merged: Comment = {
    ...entry.comment,
    ...updated,
    user: updated.user ?? entry.comment.user,
    userReaction:
      updated.userReaction !== undefined
        ? updated.userReaction
        : entry.comment.userReaction,
  };

  const next: EntityCommentsTree = {
    ...state,
    [updated.id]: { ...entry, comment: merged },
  };

  const parentId = merged.parentId;
  const parent = parentId ? state[parentId] : undefined;
  if (parentId && parent?.replies[updated.id]) {
    next[parentId] = {
      ...parent,
      replies: {
        ...parent.replies,
        [updated.id]: { ...merged, new: parent.replies[updated.id].new },
      },
    };
  }

  return next;
}
