// New in the Agora fork: no upstream @replyke/core counterpart (divergence #12).
// Copyright 2026 Jenova Marie.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useEffect } from "react";
import { useReplykeSelector } from "../../store/hooks";
import { selectUnreadCount } from "../../store/slices/appNotificationsSlice";
import { useAppNotificationsActions } from "./useAppNotificationsActions";
import useProject from "../projects/useProject";
import { useUser } from "../user";

export interface UseUnreadAppNotificationsCountValues {
  /** How many of the signed-in user's notifications are unread. */
  unreadCount: number;
  /** Ask the server again. Never throws; a failure leaves the count as it was. */
  refresh: () => Promise<void>;
}

/**
 * The unread notification count alone, for a badge. `useAppNotifications` also loads the
 * list, which a badge does not need. Both read the same store, so marking a notification
 * read through `useAppNotifications` lowers this count at once.
 *
 * Fetches once when a user is present and again whenever `refresh` is called; there is no
 * timer.
 */
function useUnreadAppNotificationsCount(): UseUnreadAppNotificationsCountValues {
  const { projectId } = useProject();
  const { user } = useUser();
  const unreadCount = useReplykeSelector(selectUnreadCount);
  const { updateUnreadCount } = useAppNotificationsActions();

  useEffect(() => {
    if (projectId && user) {
      updateUnreadCount();
    }
  }, [updateUnreadCount, projectId, user]);

  return { unreadCount, refresh: updateUnreadCount };
}

export default useUnreadAppNotificationsCount;
