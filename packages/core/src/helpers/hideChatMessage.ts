// New in the Agora fork — no upstream counterpart (divergence #9).
// Copyright 2026 Jenova Marie.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import type { ChatMessage } from "../interfaces/models/ChatMessage";

/** How a chat message was hidden: by its author, or by a moderator. */
export type HiddenChatMessage =
  | { kind: "deleted"; userDeletedAt: string }
  | { kind: "removed" };

/** The message with nothing of what it said left, marked the way it was hidden. */
export function blankHiddenChatMessage(
  message: ChatMessage,
  hidden: HiddenChatMessage
): ChatMessage {
  return {
    ...message,
    content: null,
    gif: null,
    mentions: [],
    metadata: {},
    files: undefined,
    ...(hidden.kind === "deleted"
      ? { userDeletedAt: hidden.userDeletedAt }
      : { moderationStatus: "removed" as const }),
  };
}

/**
 * A message holds a copy of the one it quotes and of the one it replies to. Returns the
 * message with those copies blanked where they are the hidden message, or null when it
 * holds no copy of it.
 */
export function blankHiddenReferences(
  message: ChatMessage,
  hiddenId: string,
  hidden: HiddenChatMessage
): ChatMessage | null {
  const quoted = message.quotedMessage?.id === hiddenId;
  const parent = message.parentMessage?.id === hiddenId;
  if (!quoted && !parent) return null;
  return {
    ...message,
    ...(quoted
      ? { quotedMessage: blankHiddenChatMessage(message.quotedMessage!, hidden) }
      : {}),
    ...(parent
      ? { parentMessage: blankHiddenChatMessage(message.parentMessage!, hidden) }
      : {}),
  };
}
