import { describe, it, expect, afterEach, vi } from "vitest";
import { act, waitFor } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks, makeUser } from "../../test-utils";
import useUserMentions, { type UseUserMentionsProps } from "./useUserMentions";

afterEach(() => {
  resetAxiosMocks();
});

// Real timers throughout — fake timers are known to corrupt React's scheduler
// for hooks that combine debounced effects with state updates. A short
// `debounceDelay` keeps these tests fast without needing to fake the clock.

describe("useUserMentions", () => {
  it("activates mention state and fetches suggestions after the debounce delay", async () => {
    const setContent = vi.fn();
    const focus = vi.fn();

    const { result, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello @ali",
          setContent,
          focus,
          cursorPosition: 10,
          isSelectionActive: false,
          debounceDelay: 10,
        },
      },
    );

    expect(result.current.isMentionActive).toBe(true);
    expect(result.current.loading).toBe(true);

    const suggestions = [makeUser({ username: "alice" }), makeUser({ id: "user-2", username: "alicia" })];
    axiosPrivate.mockResponse("get", suggestions);

    await waitFor(() => expect(result.current.mentionSuggestions).toEqual(suggestions));
    expect(result.current.loading).toBe(false);

    const [call] = axiosPrivate.calls("get");
    expect(call.config?.params).toMatchObject({ query: "ali" });

    act(() => {
      result.current.handleMentionClick(suggestions[0]);
    });

    expect(setContent).toHaveBeenCalledWith("hello @alice ");
    expect(focus).toHaveBeenCalledTimes(1);
    expect(result.current.mentions).toEqual([
      { id: "user-1", foreignId: null, username: "alice", type: "user" },
    ]);
    expect(result.current.isMentionActive).toBe(false);
    expect(result.current.mentionSuggestions).toEqual([]);
  });

  it("does not activate mention state when there is no trigger before the cursor", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello world",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 11,
          isSelectionActive: false,
          debounceDelay: 10,
        },
      },
    );

    expect(result.current.isMentionActive).toBe(false);
    expect(axiosPrivate.calls("get")).toHaveLength(0);
  });

  it("does not activate mention state while a text selection is active", () => {
    const { result } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello @ali",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 10,
          isSelectionActive: true,
          debounceDelay: 10,
        },
      },
    );

    expect(result.current.isMentionActive).toBe(false);
  });

  it("addMention is idempotent for the same user ID and throws for a usernameless user", () => {
    const { result } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 0,
          isSelectionActive: false,
        },
      },
    );

    const alice = makeUser({ username: "alice" });

    act(() => {
      result.current.addMention(alice);
      result.current.addMention(alice);
    });
    expect(result.current.mentions).toHaveLength(1);

    expect(() => result.current.addMention(makeUser({ username: null }))).toThrow(
      "User has no username set",
    );
  });

  it("resetMentions clears all mention state", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello @ali",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 10,
          isSelectionActive: false,
          debounceDelay: 10,
        },
      },
    );

    axiosPrivate.mockResponse("get", [makeUser({ username: "alice" })]);
    await waitFor(() => expect(result.current.mentionSuggestions).toHaveLength(1));

    act(() => {
      result.current.resetMentions();
    });

    expect(result.current.isMentionActive).toBe(false);
    expect(result.current.mentionSuggestions).toEqual([]);
    expect(result.current.loading).toBe(false);
  });

  it("swallows a debounced fetch failure without throwing", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello @ali",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 10,
          isSelectionActive: false,
          debounceDelay: 10,
        },
      },
    );

    axiosPrivate.mockError("get", 500, { message: "Internal error" });

    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.mentionSuggestions).toEqual([]);
  });

  it("detects a mention typed at the start of a new line", () => {
    const { result } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello\n@ali",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 10,
          isSelectionActive: false,
          debounceDelay: 10,
        },
      },
    );

    expect(result.current.isMentionActive).toBe(true);
  });

  it("replaces the word at the cursor, not an earlier match, and returns the new cursor", async () => {
    const setContent = vi.fn();
    const content = "mail @al then\n@al";

    const { result, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content,
          setContent,
          focus: vi.fn(),
          cursorPosition: content.length,
          isSelectionActive: false,
          minChars: 1,
          debounceDelay: 10,
        },
      },
    );

    const alice = makeUser({ username: "alice" });
    axiosPrivate.mockResponse("get", [alice]);
    await waitFor(() => expect(result.current.mentionSuggestions).toHaveLength(1));

    let cursor = -1;
    act(() => {
      cursor = result.current.handleMentionClick(alice);
    });

    expect(setContent).toHaveBeenCalledWith("mail @al then\n@alice ");
    expect(cursor).toBe("mail @al then\n@alice ".length);
  });

  it("offers only users who have a username", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      {
        initialProps: {
          content: "hello @ali",
          setContent: vi.fn(),
          focus: vi.fn(),
          cursorPosition: 10,
          isSelectionActive: false,
          debounceDelay: 10,
        },
      },
    );

    const alice = makeUser({ username: "alice" });
    axiosPrivate.mockResponse("get", [makeUser({ id: "user-2", username: null }), alice]);

    await waitFor(() => expect(result.current.mentionSuggestions).toEqual([alice]));
  });

  it("drops a mention once an edit removes it from the content", async () => {
    const initialProps: UseUserMentionsProps = {
      content: "hello @ali",
      setContent: vi.fn(),
      focus: vi.fn(),
      cursorPosition: 10,
      isSelectionActive: false,
      debounceDelay: 10,
    };

    const { result, rerender, axiosPrivate } = renderHookWithAxios(
      (props: UseUserMentionsProps) => useUserMentions(props),
      { initialProps },
    );

    const alice = makeUser({ username: "alice" });
    axiosPrivate.mockResponse("get", [alice]);
    await waitFor(() => expect(result.current.mentionSuggestions).toHaveLength(1));

    act(() => {
      result.current.handleMentionClick(alice);
    });
    rerender({ ...initialProps, content: "hello @alice ", cursorPosition: 13 });
    expect(result.current.mentions).toHaveLength(1);

    // A longer name is not the same mention.
    rerender({ ...initialProps, content: "hello @alicent ", cursorPosition: 15 });
    await waitFor(() => expect(result.current.mentions).toEqual([]));
  });
});
