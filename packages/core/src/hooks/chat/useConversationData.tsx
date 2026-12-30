// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — passes on loadFailed / errorStatus / refetch,
// retryMessage / discardFailedMessage and the loadMembers switch (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import useLiveChatMessages from "./messages/useLiveChatMessages";
import useSendMessage from "./messages/useSendMessage";
import { SendMessageParams } from "./messages/useSendMessage";
import useConversationMembers, {
  UseConversationMembersValues,
} from "./conversations/useConversationMembers";
import useMarkConversationAsRead from "./useMarkConversationAsRead";
import useTypingIndicator from "./useTypingIndicator";
import useFailedMessages, {
  UseFailedMessagesValues,
} from "./messages/useFailedMessages";
import { ChatMessage } from "../../interfaces/models/ChatMessage";

export interface UseConversationDataProps {
  conversationId: string;
  /** Agora: `false` skips reading the member list. Default `true`. */
  loadMembers?: boolean;
}

export interface UseConversationDataValues {
  // Messages
  messages: ChatMessage[];
  messagesLoading: boolean;
  hasMore: boolean;
  loadOlder: () => Promise<void>;
  /** Agora: true when the first page of messages failed to load. */
  loadFailed: boolean;
  /** Agora: the HTTP status of that failure, or null. */
  errorStatus: number | null;
  /** Agora: load the first page of messages again. Never rejects. */
  refetch: () => Promise<void>;

  // Send
  send: (params: SendMessageParams) => Promise<ChatMessage>;
  /** Agora: send a failed message again, in place and with the same `localId`. */
  retryMessage: UseFailedMessagesValues["retryMessage"];
  /** Agora: drop a message that was never sent. */
  discardFailedMessage: UseFailedMessagesValues["discardFailedMessage"];

  // Members
  members: UseConversationMembersValues["members"];
  membersLoading: UseConversationMembersValues["loading"];
  addMember: UseConversationMembersValues["addMember"];
  removeMember: UseConversationMembersValues["removeMember"];
  leave: UseConversationMembersValues["leave"];
  changeRole: UseConversationMembersValues["changeRole"];
  upsertMember: UseConversationMembersValues["upsertMember"];
  removeMemberLocally: UseConversationMembersValues["removeMemberLocally"];

  // Read state
  mark: ({ messageId }: { messageId: string }) => Promise<void>;

  // Typing
  typingUsers: string[];
  startTyping: () => void;
  stopTyping: () => void;
}

/**
 * High-level composition hook that powers ConversationProvider.
 * Combines messages, send, members, read-state, and typing indicators into one object.
 */
function useConversationData({
  conversationId,
  loadMembers = true,
}: UseConversationDataProps): UseConversationDataValues {
  const {
    messages,
    loading: messagesLoading,
    hasMore,
    loadOlder,
    loadFailed,
    errorStatus,
    refetch,
  } = useLiveChatMessages({
    conversationId,
  });

  const send = useSendMessage({ conversationId });
  const { retryMessage, discardFailedMessage } = useFailedMessages({
    conversationId,
  });

  const {
    members,
    loading: membersLoading,
    addMember,
    removeMember,
    leave,
    changeRole,
    upsertMember,
    removeMemberLocally,
  } = useConversationMembers({ conversationId, enabled: loadMembers });

  const mark = useMarkConversationAsRead({ conversationId });

  const { typingUsers, startTyping, stopTyping } = useTypingIndicator({
    conversationId,
  });

  return {
    messages,
    messagesLoading,
    hasMore,
    loadOlder,
    loadFailed,
    errorStatus,
    refetch,
    send,
    retryMessage,
    discardFailedMessage,
    members,
    membersLoading,
    addMember,
    removeMember,
    leave,
    changeRole,
    upsertMember,
    removeMemberLocally,
    mark,
    typingUsers,
    startTyping,
    stopTyping,
  };
}

export default useConversationData;
