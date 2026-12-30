// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie — tests for the "hug" reaction (divergence #15).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { describe, it, expect, afterEach, vi } from "vitest";
import { act } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks, makeEntity } from "../../test-utils";
import useReactionToggle from "./useReactionToggle";
import type { ReactionCounts } from "../../interfaces/models/Reaction";

afterEach(() => {
  resetAxiosMocks();
});

// What a server older than the hug reaction sends: eight keys, no `hug`.
const eightKeys: ReactionCounts = {
  upvote: 0, downvote: 0, like: 0, love: 3, wow: 0, sad: 0, angry: 0, funny: 0,
};

describe("useReactionToggle — hug (Agora)", () => {
  it("counts a hug from 0 when the counts carry no hug key", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(() =>
      useReactionToggle({
        targetType: "entity",
        targetId: "entity-1",
        initialReactionCounts: eightKeys,
      }),
    );

    // Never answered, so what is read below is the optimistic state.
    vi.mocked(axiosPrivate.instance.post).mockReturnValue(new Promise(() => {}));

    act(() => {
      void result.current.toggleReaction({ reactionType: "hug" });
    });

    expect(result.current.currentReaction).toBe("hug");
    expect(result.current.reactionCounts.hug).toBe(1);
    expect(result.current.reactionCounts.love).toBe(3);

    const [call] = axiosPrivate.calls("post");
    expect(call.body).toEqual({ reactionType: "hug" });
  });

  it("moves a love to a hug and takes the server's counts", async () => {
    const initialReactionCounts = { ...eightKeys };
    const { result, axiosPrivate } = renderHookWithAxios(() =>
      useReactionToggle({
        targetType: "entity",
        targetId: "entity-1",
        initialReaction: "love",
        initialReactionCounts,
      }),
    );

    const updated = makeEntity({
      userReaction: "hug",
      reactionCounts: { ...eightKeys, love: 2, hug: 1 },
    });
    axiosPrivate.mockResponse("post", updated);

    await act(async () => {
      await result.current.toggleReaction({ reactionType: "hug" });
    });

    expect(result.current.currentReaction).toBe("hug");
    expect(result.current.reactionCounts).toEqual({ ...eightKeys, love: 2, hug: 1 });
  });

  it("takes a hug away without going below 0 when the key is absent", async () => {
    const initialReactionCounts = { ...eightKeys };
    const { result, axiosPrivate } = renderHookWithAxios(() =>
      useReactionToggle({
        targetType: "entity",
        targetId: "entity-1",
        initialReaction: "hug",
        initialReactionCounts,
      }),
    );

    vi.mocked(axiosPrivate.instance.delete).mockReturnValue(new Promise(() => {}));

    act(() => {
      void result.current.toggleReaction({ reactionType: "hug" });
    });

    expect(result.current.currentReaction).toBeNull();
    expect(result.current.reactionCounts.hug).toBe(0);
  });
});
