// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie. Licensed under the Apache License, Version 2.0.
// See the LICENSE and NOTICE files.
import { useCallback } from "react";
import { useStore } from "react-redux";
import { useReplykeDispatch } from "../../../store/hooks";
import { discardOptimisticMessage } from "../../../store/slices/chatSlice";
import type { ReplykeState } from "../../../store/replykeReducers";
import type { ChatMessage } from "../../../interfaces/models/ChatMessage";
import { forgetSend, recallSend } from "../../../helpers/pendingChatSends";
import useSendMessage from "./useSendMessage";

export interface UseFailedMessagesProps {
  conversationId: string;
}

export interface UseFailedMessagesValues {
  /**
   * Send a failed message again, in place and with the same `localId` (and the same files).
   * Resolves to the delivered message. When the first try was delivered after all, nothing
   * is sent and that message is returned. Rejects when the send fails again, or when there
   * is no unsent message with that `localId`.
   */
  retryMessage: (localId: string) => Promise<ChatMessage>;
  /** Drop a message that was never sent. Does nothing to a delivered message. */
  discardFailedMessage: (localId: string) => void;
}

/** Retry or drop the entries `useSendMessage` marked `sendFailed`. */
function useFailedMessages({
  conversationId,
}: UseFailedMessagesProps): UseFailedMessagesValues {
  const dispatch = useReplykeDispatch();
  const store = useStore<{ replyke: ReplykeState }>();
  const send = useSendMessage({ conversationId });

  const retryMessage = useCallback(
    async (localId: string): Promise<ChatMessage> => {
      const held = store
        .getState()
        .replyke.chat.messages[conversationId]?.items.find(
          (m) => m.localId === localId
        );
      if (held && !held.id.startsWith("temp-")) return held;

      const saved = recallSend(localId);
      if (!saved || saved.conversationId !== conversationId) {
        throw new Error("No unsent message with that localId.");
      }
      return send({ ...saved.params, localId });
    },
    [store, conversationId, send]
  );

  const discardFailedMessage = useCallback(
    (localId: string) => {
      dispatch(discardOptimisticMessage({ conversationId, localId }));
      forgetSend(localId);
    },
    [dispatch, conversationId]
  );

  return { retryMessage, discardFailedMessage };
}

export default useFailedMessages;
