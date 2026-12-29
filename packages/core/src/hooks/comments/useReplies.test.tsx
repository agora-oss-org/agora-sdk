import { describe, it, expect, afterEach, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";

import { resetAxiosMocks } from "../../test-utils";
import { renderWithCommentSection, makeComment, makeEntity } from "./testHelpers";
import useReplies from "./useReplies";
import type { EntityCommentsTree } from "../../interfaces/EntityCommentsTree";
import type { PaginatedResponse } from "../../interfaces/PaginatedResponse";
import type { Comment } from "../../interfaces/models/Comment";

afterEach(() => {
  resetAxiosMocks();
});

const VALID_COMMENT_ID = "11111111-1111-4111-8111-111111111111";
const ENTITY_ID = "22222222-2222-4222-8222-222222222222";

function makePage(comments: Comment[]): PaginatedResponse<Comment> {
  return {
    data: comments,
    pagination: { page: 1, pageSize: 5, totalPages: 1, totalItems: comments.length, hasMore: false },
  };
}

describe("useReplies", () => {
  it("returns empty replies when the comment is not found in the tree", () => {
    const { result, axiosPrivate } = renderWithCommentSection(
      () => useReplies({ commentId: "missing-comment", sortBy: "new" }),
      { commentSectionValue: { entityCommentsTree: {}, addCommentsToTree: vi.fn() } },
    );

    expect(result.current.replies).toEqual([]);
    expect(result.current.newReplies).toEqual([]);
    expect(result.current.page).toBe(0);
    expect(axiosPrivate.calls("get")).toHaveLength(0);
  });

  it("splits existing replies into already-seen vs. new (sorted most-recent-first)", () => {
    const oldReply = makeComment({ id: "reply-old", parentId: VALID_COMMENT_ID });
    const newReply1 = makeComment({
      id: "reply-new-1",
      parentId: VALID_COMMENT_ID,
      createdAt: "2024-01-01T00:00:00.000Z",
    });
    const newReply2 = makeComment({
      id: "reply-new-2",
      parentId: VALID_COMMENT_ID,
      createdAt: "2024-01-02T00:00:00.000Z",
    });

    const entityCommentsTree: EntityCommentsTree = {
      [VALID_COMMENT_ID]: {
        comment: makeComment({ id: VALID_COMMENT_ID }),
        new: false,
        replies: {
          [oldReply.id]: { ...oldReply, new: false },
          [newReply1.id]: { ...newReply1, new: true },
          [newReply2.id]: { ...newReply2, new: true },
        },
      },
    };

    const { result } = renderWithCommentSection(
      () => useReplies({ commentId: VALID_COMMENT_ID, sortBy: "new" }),
      { commentSectionValue: { entityCommentsTree, addCommentsToTree: vi.fn() } },
    );

    expect(result.current.replies.map((r) => r.id)).toEqual(["reply-old"]);
    expect(result.current.newReplies.map((r) => r.id)).toEqual([
      "reply-new-2",
      "reply-new-1",
    ]);
  });

  it("fetches a page of replies and merges them into the comment tree once paged past 0", async () => {
    const addCommentsToTree = vi.fn();
    const entityCommentsTree: EntityCommentsTree = {
      [VALID_COMMENT_ID]: {
        comment: makeComment({ id: VALID_COMMENT_ID }),
        new: false,
        replies: {},
      },
    };

    const { result, axiosPrivate } = renderWithCommentSection(
      () => useReplies({ commentId: VALID_COMMENT_ID, sortBy: "new" }),
      {
        commentSectionValue: {
          entityCommentsTree,
          addCommentsToTree,
          entity: makeEntity({ id: ENTITY_ID }),
        },
      },
    );

    const fetchedReply = makeComment({ id: "reply-1", parentId: VALID_COMMENT_ID });
    axiosPrivate.mockResponse("get", makePage([fetchedReply]));

    act(() => {
      result.current.setPage(1);
    });

    await waitFor(() => expect(result.current.loading).toBe(false));

    const [call] = axiosPrivate.calls("get");
    expect(call.config?.params).toMatchObject({
      parentId: VALID_COMMENT_ID,
      page: 1,
      include: "user",
    });
    expect(addCommentsToTree).toHaveBeenCalledWith([fetchedReply]);
  });

  it("does not fetch when the comment ID is not a valid UUID (e.g. an optimistic temp ID)", async () => {
    const entityCommentsTree: EntityCommentsTree = {
      "temp-123": {
        comment: makeComment({ id: "temp-123" }),
        new: true,
        replies: {},
      },
    };

    const { result, axiosPrivate } = renderWithCommentSection(
      () => useReplies({ commentId: "temp-123", sortBy: "new" }),
      { commentSectionValue: { entityCommentsTree, addCommentsToTree: vi.fn() } },
    );

    act(() => {
      result.current.setPage(1);
    });

    expect(axiosPrivate.calls("get")).toHaveLength(0);
  });

  it("sends the entity's id, which the server requires on every comment listing", async () => {
    const entityCommentsTree: EntityCommentsTree = {
      [VALID_COMMENT_ID]: {
        comment: makeComment({ id: VALID_COMMENT_ID, repliesCount: 1 }),
        new: false,
        replies: {},
      },
    };

    const { result, axiosPrivate } = renderWithCommentSection(
      () => useReplies({ commentId: VALID_COMMENT_ID, sortBy: "createdAt", sortDir: "asc" }),
      {
        commentSectionValue: {
          entityCommentsTree,
          addCommentsToTree: vi.fn(),
          entity: makeEntity({ id: ENTITY_ID }),
        },
      },
    );
    axiosPrivate.mockResponse("get", makePage([]));

    expect(result.current.hasMore).toBe(true);
    act(() => {
      result.current.loadMore();
    });

    await waitFor(() => expect(result.current.hasMore).toBe(false));
    const [call] = axiosPrivate.calls("get");
    expect(call.config?.params).toMatchObject({
      entityId: ENTITY_ID,
      parentId: VALID_COMMENT_ID,
      page: 1,
    });
  });

  it("asks for the same page again after a failed load", async () => {
    const entityCommentsTree: EntityCommentsTree = {
      [VALID_COMMENT_ID]: {
        comment: makeComment({ id: VALID_COMMENT_ID, repliesCount: 2 }),
        new: false,
        replies: {},
      },
    };
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});

    const { result, axiosPrivate } = renderWithCommentSection(
      () => useReplies({ commentId: VALID_COMMENT_ID, sortBy: "createdAt" }),
      {
        commentSectionValue: {
          entityCommentsTree,
          addCommentsToTree: vi.fn(),
          entity: makeEntity({ id: ENTITY_ID }),
        },
      },
    );

    axiosPrivate.mockError("get", 500);
    act(() => {
      result.current.loadMore();
    });
    await waitFor(() => expect(result.current.page).toBe(0));
    await waitFor(() => expect(result.current.loading).toBe(false));

    axiosPrivate.mockResponse("get", makePage([]));
    act(() => {
      result.current.loadMore();
    });
    await waitFor(() => expect(axiosPrivate.calls("get")).toHaveLength(2));

    expect(axiosPrivate.calls("get").map((c) => c.config?.params.page)).toEqual([1, 1]);
    errorSpy.mockRestore();
  });

  it("keeps its hook count when the comment arrives in the tree after the first render", () => {
    let tree: EntityCommentsTree = {};
    const value = { addCommentsToTree: vi.fn(), entity: makeEntity({ id: ENTITY_ID }) };

    const { result, rerender } = renderWithCommentSection(
      () => useReplies({ commentId: VALID_COMMENT_ID, sortBy: "createdAt" }),
      {
        commentSectionValue: {
          ...value,
          get entityCommentsTree() {
            return tree;
          },
        },
      },
    );
    expect(result.current.replies).toEqual([]);

    tree = {
      [VALID_COMMENT_ID]: {
        comment: makeComment({ id: VALID_COMMENT_ID }),
        new: false,
        replies: {},
      },
    };
    expect(() => rerender()).not.toThrow();
  });
});
