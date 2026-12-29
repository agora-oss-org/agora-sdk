import { describe, it, expect } from "vitest";

import { makeComment } from "../test-utils";
import type { EntityCommentsTree } from "../interfaces/EntityCommentsTree";
import { markCommentAsDeletedInTree } from "./markCommentAsDeletedInTree";
import { removeCommentFromTree } from "./removeCommentFromTree";
import { updateCommentInTree } from "./updateCommentInTree";

function treeWithReply(): EntityCommentsTree {
  const parent = makeComment({ id: "parent" });
  const reply = makeComment({ id: "reply", parentId: "parent", content: "hello" });
  return {
    parent: { comment: parent, new: false, replies: { reply: { ...reply, new: true } } },
    reply: { comment: reply, new: true, replies: {} },
  };
}

describe("markCommentAsDeletedInTree", () => {
  it("blanks a reply in its parent's replies too, which is what useReplies reads", () => {
    const next = markCommentAsDeletedInTree(treeWithReply(), "reply");

    expect(next.reply.comment.content).toBeNull();
    expect(next.reply.comment.userDeletedAt).toBeTruthy();
    expect(next.parent.replies.reply.content).toBeNull();
    expect(next.parent.replies.reply.userDeletedAt).toBeTruthy();
    expect(next.parent.replies.reply.new).toBe(true);
  });

  it("leaves the tree alone for an unknown id", () => {
    const tree = treeWithReply();
    expect(markCommentAsDeletedInTree(tree, "nope")).toBe(tree);
  });
});

describe("removeCommentFromTree", () => {
  it("does nothing for a comment that is not in the tree", () => {
    const tree = treeWithReply();
    expect(removeCommentFromTree(tree, "nope")).toBe(tree);
  });

  it("removes a reply whose parent is already gone", () => {
    const { reply } = treeWithReply();
    expect(removeCommentFromTree({ reply }, "reply")).toEqual({});
  });
});

describe("updateCommentInTree", () => {
  it("puts the new text in both copies of a reply and keeps what the server left out", () => {
    const tree = treeWithReply();
    const author = { id: "u1", username: "sam" } as never;
    tree.reply.comment = { ...tree.reply.comment, user: author, userReaction: "upvote" };

    const edited = makeComment({ id: "reply", parentId: "parent", content: "edited" });
    delete edited.user;
    delete edited.userReaction;
    const next = updateCommentInTree(tree, edited);

    expect(next.reply.comment.content).toBe("edited");
    expect(next.reply.comment.user).toBe(author);
    expect(next.reply.comment.userReaction).toBe("upvote");
    expect(next.parent.replies.reply.content).toBe("edited");
    expect(next.parent.replies.reply.new).toBe(true);
    expect(next.reply.new).toBe(true);
  });

  it("leaves the tree alone for a comment it does not hold", () => {
    const tree = treeWithReply();
    expect(updateCommentInTree(tree, makeComment({ id: "nope" }))).toBe(tree);
  });
});
