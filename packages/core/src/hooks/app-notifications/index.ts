// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — export useUnreadAppNotificationsCount (divergence
// #12).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
// Export Redux-powered app notifications hooks
export { default as useAppNotifications } from "./useAppNotifications";
export { default as useAppNotificationsActions } from "./useAppNotificationsActions";
export { default as useUnreadAppNotificationsCount } from "./useUnreadAppNotificationsCount";
export type { UseUnreadAppNotificationsCountValues } from "./useUnreadAppNotificationsCount";

// Re-export types for primary hook
export type {
  UseAppNotificationsProps,
  UseAppNotificationsValues,
} from "./useAppNotifications";
