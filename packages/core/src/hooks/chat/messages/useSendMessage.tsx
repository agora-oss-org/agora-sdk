// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — a send can reuse an earlier try's localId, and
// remembers what it was asked to post so it can be retried (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback } from "react";
import { useStore } from "react-redux";
import { useReplykeDispatch, useReplykeSelector } from "../../../store/hooks";
import {
  addOptimisticMessage,
  upsertMessage,
  failOptimisticMessage,
} from "../../../store/slices/chatSlice";
import { selectUser } from "../../../store/slices/userSlice";
import { selectUser as selectAuthUser } from "../../../store/slices/authSlice";
import { ChatMessage } from "../../../interfaces/models/ChatMessage";
import { GifData } from "../../../interfaces/models/Comment";
import { Mention } from "../../../interfaces/models/Mention";
import useAxiosPrivate from "../../../config/useAxiosPrivate";
import useProject from "../../projects/useProject";
import { handleError } from "../../../utils/handleError";
import { SpaceReputationContextParams } from "../../../interfaces/SpaceReputation";
import { buildSpaceReputationParams } from "../../../utils/spaceReputationParams";
import type { ReplykeState } from "../../../store/replykeReducers";
import { forgetSend, rememberSend } from "../../../helpers/pendingChatSends";

export interface SendMessageParams extends SpaceReputationContextParams {
  content?: string;
  gif?: GifData;
  mentions?: Mention[];
  metadata?: Record<string, any>;
  quotedMessageId?: string | null;
  parentMessageId?: string | null;
  files?: File[];
  /**
   * Agora: the `localId` of an earlier try that failed. The retry replaces that entry
   * and sends the same `localId`, so a server that remembers it answers with the message it
   * already has. Omit for a new message. See also `useFailedMessages().retryMessage`.
   */
  localId?: string;
}

export interface UseSendMessageProps {
  conversationId: string;
}

function useSendMessage({
  conversationId,
}: UseSendMessageProps): (params: SendMessageParams) => Promise<ChatMessage> {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();
  const axios = useAxiosPrivate();
  const store = useStore<{ replyke: ReplykeState }>();

  // Get current user for the optimistic message
  const user = useReplykeSelector(selectUser);
  const authUser = useReplykeSelector(selectAuthUser);
  const currentUser = user || authUser;

  const send = useCallback(
    async ({
      content,
      gif,
      mentions,
      metadata,
      quotedMessageId,
      parentMessageId,
      files,
      spaceReputation,
      spaceReputationId,
      spaceReputationDescendants,
      localId: earlierLocalId,
    }: SendMessageParams): Promise<ChatMessage> => {
      if (!projectId) throw new Error("No projectId available.");
      if (!conversationId) throw new Error("No conversationId provided.");

      const reputationParams = buildSpaceReputationParams({
        spaceReputation,
        spaceReputationId,
        spaceReputationDescendants,
      });

      // Agora: a retry. A first try that was delivered after all, or is still on its way,
      // must not be posted again.
      if (earlierLocalId) {
        const earlier = store
          .getState()
          .replyke.chat.messages[conversationId]?.items.find(
            (m) => m.localId === earlierLocalId
          );
        if (earlier && !earlier.id.startsWith("temp-")) return earlier;
        if (earlier && !earlier.sendFailed) {
          throw new Error("That message is still being sent.");
        }
      }

      const localId = earlierLocalId ?? crypto.randomUUID();
      rememberSend(localId, {
        conversationId,
        params: {
          content,
          gif,
          mentions,
          metadata,
          quotedMessageId,
          parentMessageId,
          files,
          spaceReputation,
          spaceReputationId,
          spaceReputationDescendants,
        },
      });
      const now = new Date().toISOString();

      // Insert optimistic message immediately
      const optimisticMsg: ChatMessage = {
        id: `temp-${localId}`,
        localId,
        projectId,
        conversationId,
        userId: currentUser?.id ?? null,
        content: content ?? null,
        gif: gif ?? null,
        mentions: mentions ?? [],
        metadata: metadata ?? {},
        parentMessageId: parentMessageId ?? null,
        quotedMessageId: quotedMessageId ?? null,
        threadReplyCount: 0,
        reactionCounts: {},
        userReactions: [],
        editedAt: null,
        userDeletedAt: null,
        moderationStatus: null,
        moderatedAt: null,
        moderatedById: null,
        moderatedByType: null,
        moderationReason: null,
        createdAt: now,
        updatedAt: now,
        user: currentUser ?? null,
      };
      dispatch(addOptimisticMessage(optimisticMsg));

      try {
        let response;

        if (files && files.length > 0) {
          // Multipart upload when files are attached
          const formData = new FormData();
          formData.append("localId", localId);
          if (content) formData.append("content", content);
          if (gif) formData.append("gif", JSON.stringify(gif));
          if (mentions && mentions.length > 0)
            formData.append("mentions", JSON.stringify(mentions));
          if (metadata && Object.keys(metadata).length > 0)
            formData.append("metadata", JSON.stringify(metadata));
          if (quotedMessageId) formData.append("quotedMessageId", quotedMessageId);
          if (parentMessageId) formData.append("parentMessageId", parentMessageId);
          files.forEach((file) => formData.append("files", file));
          response = await axios.post(
            `/${projectId}/chat/conversations/${conversationId}/messages`,
            formData,
            { headers: { "Content-Type": "multipart/form-data" }, params: reputationParams }
          );
        } else {
          // JSON body for text/gif-only messages
          response = await axios.post(
            `/${projectId}/chat/conversations/${conversationId}/messages`,
            {
              localId,
              ...(content !== undefined && { content }),
              ...(gif !== undefined && { gif }),
              ...(mentions !== undefined && { mentions }),
              ...(metadata !== undefined && { metadata }),
              ...(quotedMessageId !== undefined && { quotedMessageId }),
              ...(parentMessageId !== undefined && { parentMessageId }),
            },
            { params: reputationParams }
          );
        }

        const confirmedMsg = response.data as ChatMessage;
        dispatch(upsertMessage(confirmedMsg));
        forgetSend(localId);
        return confirmedMsg;
      } catch (err) {
        dispatch(failOptimisticMessage({ conversationId, localId }));
        handleError(err, "Failed to send message");
        throw err;
      }
    },
    [projectId, conversationId, currentUser, axios, dispatch, store]
  );

  return send;
}

export default useSendMessage;
