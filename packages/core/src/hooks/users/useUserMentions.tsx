// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — detects a mention after any whitespace, replaces the
// word at the cursor and returns the new cursor position, drops mentions edited out of the
// content, and skips users with no username (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useState, useEffect, useCallback, useRef } from "react";
import { User } from "../../interfaces/models/User";
import { Mention } from "../../interfaces/models/Mention";
import useFetchUserSuggestions from "./useFetchUserSuggestions";
import { handleError } from "../../utils/handleError";

function escapeRegex(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

const isWhitespace = (char: string | undefined) => char !== undefined && /\s/.test(char);

/** True when `<trigger><username>` stands in the content as a whole word. */
function contentNames(content: string, trigger: string, username: string): boolean {
  return new RegExp(
    `(^|\\s)${escapeRegex(trigger)}${escapeRegex(username)}(?![\\w.])`
  ).test(content);
}

export interface UseUserMentionsProps {
  content: string;
  setContent: (value: string) => void;
  focus: () => void;
  cursorPosition: number;
  isSelectionActive: boolean;
  trigger?: string;
  minChars?: number;
  debounceDelay?: number;
  validPattern?: string;
}

export interface UseUserMentionsValues {
  isMentionActive: boolean;
  loading: boolean;
  /** People who can be mentioned: only users with a username are offered. */
  mentionSuggestions: User[];
  /**
   * Writes the picked user's mention over the word at the cursor and returns where the
   * cursor belongs afterwards (just past the mention and its space). A plain textarea can
   * ignore the number; a controlled input (React Native) sets its selection to it.
   */
  handleMentionClick: (user: User) => number;
  /**
   * The users mentioned so far. A mention is dropped once an edit removes its
   * `@username` from the content, so a post never notifies someone it no longer names.
   */
  mentions: Mention[];
  addMention: (user: User) => void;
  resetMentions: () => void;
}

const useUserMentions = ({
  content,
  setContent,
  focus,
  cursorPosition,
  isSelectionActive,
  trigger = "@",
  minChars = 3,
  debounceDelay = 1000,
  validPattern = "[\\w.]+",
}: UseUserMentionsProps): UseUserMentionsValues => {
  const fetchMentionSuggestions = useFetchUserSuggestions();

  const [loadingState, setLoadingState] = useState(false);

  const [mentions, setMentions] = useState<Mention[]>([]);
  const [isMentionActive, setIsMentionActive] = useState(false);
  const [mentionTrigger, setMentionTrigger] = useState("");
  const [mentionSuggestions, setMentionSuggestions] = useState<User[]>([]);
  const debounceTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const resetMentions = () => {
    setMentions([]);
    setIsMentionActive(false);
    setMentionTrigger("");
    setMentionSuggestions([]);
    setLoadingState(false);
  };

  const addMention = (user: User) => {
    if (!user.username) throw new Error("User has no username set");
    setMentions((prevMentions) => {
      // Check if the user already exists based on id
      if (prevMentions.some((mention) => mention.id === user.id)) {
        return prevMentions; // Return the previous mentions if the user already exists
      }

      // Add the new mention if it doesn't already exist
      return [
        ...prevMentions,
        {
          id: user.id,
          foreignId: user.foreignId,
          username: user.username!,
          type: "user" as const,
        },
      ];
    });
  };

  const handleMentionClick = (user: User): number => {
    const inserted = `${trigger}${user.username}`;

    // Replace the word the cursor is in. The earlier version replaced the first
    // `<trigger><partial>` anywhere in the content, which rewrote the wrong word when
    // the same partial appeared earlier in the text.
    const at = Math.max(0, Math.min(cursorPosition, content.length));
    let start = at;
    while (start > 0 && !isWhitespace(content[start - 1])) start--;
    let end = at;
    while (end < content.length && !isWhitespace(content[end])) end++;

    let nextCursor: number;
    if (content.startsWith(trigger, start)) {
      // One space after the mention, without doubling one that is already there.
      const tail = content.slice(end);
      const gap = /^[ \t]/.test(tail) ? "" : " ";
      setContent(content.slice(0, start) + inserted + gap + tail);
      nextCursor = start + inserted.length + 1;
    } else {
      // The cursor moved off the mention word before the click landed: fall back to the
      // first match, as before.
      const mentionRegex = new RegExp(`${escapeRegex(trigger)}${escapeRegex(mentionTrigger)}(\\s|$)`);
      const match = mentionRegex.exec(content);
      setContent(content.replace(mentionRegex, `${inserted} `));
      nextCursor = match ? match.index + inserted.length + 1 : content.length;
    }

    addMention(user);

    setIsMentionActive(false);
    setMentionTrigger("");
    setMentionSuggestions([]);
    setLoadingState(false);
    focus();
    return nextCursor;
  };

  const handleFetchMentionSuggestions = useCallback(
    async (query: string) => {
      try {
        const suggestions = await fetchMentionSuggestions({ query });

        // The search matches display names too, but a mention is written as
        // `<trigger><username>`, so a user without a username cannot be mentioned
        // (addMention throws for one). They are not offered.
        const mentionable = (suggestions ?? []).filter((user) => !!user.username);

        if (mentionable.length > 0) {
          setMentionSuggestions(mentionable); // Replace with fetched data
        } else {
          setMentionSuggestions([]);
          setIsMentionActive(false);
        }
      } catch (err) {
        handleError(err, "Error fetching mentions");
      } finally {
        setLoadingState(false); // Set to false after data is fetched
      }
    },
    [fetchMentionSuggestions]
  );

  useEffect(() => {
    let start = cursorPosition - 1;

    // Move backward from cursor to find the word directly before the cursor. Any
    // whitespace ends the word: stopping at a space only meant a mention typed at the
    // start of a new line was never detected.
    while (start >= 0 && !isWhitespace(content[start])) {
      start--;
    }

    // Extract potential trigger word (start + 1 because `start` is on the space)
    const potentialTrigger = content.slice(start + 1, cursorPosition);

    const validMentionPattern = new RegExp("^" + escapeRegex(trigger) + validPattern + "$");

    if (
      !isSelectionActive &&
      validMentionPattern.test(potentialTrigger) &&
      potentialTrigger.length >= trigger.length + minChars
    ) {
      const triggerText = potentialTrigger.slice(trigger.length);
      setMentionTrigger(triggerText);
      setIsMentionActive(true);
      setLoadingState(true);

      // Clear the previous debounce timer
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      // Set a new debounce timer
      debounceTimerRef.current = setTimeout(() => {
        handleFetchMentionSuggestions(triggerText);
      }, debounceDelay);
    } else {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }

      setMentionTrigger("");
      setIsMentionActive(false);
      setMentionSuggestions([]);
      setLoadingState(false);
    }

    // Cleanup on component unmount to clear any remaining timer
    return () => {
      if (debounceTimerRef.current) {
        clearTimeout(debounceTimerRef.current);
      }
    };
  }, [
    cursorPosition,
    isSelectionActive,
    handleFetchMentionSuggestions,
    content,
    trigger,
    minChars,
    debounceDelay,
    validPattern,
  ]);

  // Drop a mention once an edit removes its `<trigger><username>` from the content.
  // Only a mention the previous content named is dropped, so one added by hand with
  // addMention (no text yet) stays.
  const previousContentRef = useRef(content);
  useEffect(() => {
    const previous = previousContentRef.current;
    previousContentRef.current = content;
    if (previous === content) return;
    setMentions((current) => {
      const kept = current.filter(
        (mention) =>
          mention.type !== "user" ||
          !contentNames(previous, trigger, mention.username) ||
          contentNames(content, trigger, mention.username)
      );
      return kept.length === current.length ? current : kept;
    });
  }, [content, trigger]);

  return {
    isMentionActive,
    loading: loadingState,
    mentionSuggestions,
    handleMentionClick,
    mentions,
    addMention,
    resetMentions,
  };
};

export default useUserMentions;
