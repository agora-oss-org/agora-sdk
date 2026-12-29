// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — `loadFailed` state, the `firstPageFailed` action and
// its selector (divergence #9).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { createSlice, PayloadAction } from "@reduxjs/toolkit";
import { resetAccountScopedState } from "../actions";
import type { UnifiedAppNotification, NotificationTemplates } from "../../interfaces/models/AppNotification";
import type { ReplykeState } from '../replykeReducers';

// State interface
export interface AppNotificationsState {
  // Core data
  notifications: UnifiedAppNotification[];
  unreadCount: number;
  
  // UI state
  loading: boolean;
  hasMore: boolean;
  // True when the last load of the first page failed. Without it a failed load and an
  // empty inbox look the same to a screen. Cleared when a load starts or succeeds.
  loadFailed: boolean;
  
  // Pagination
  page: number;
  limit: number;
  
  // Configuration
  notificationTemplates?: Partial<NotificationTemplates>;
  
  // Project context (needed for API calls)
  currentProjectId?: string;
}

// Initial state
const initialState: AppNotificationsState = {
  notifications: [],
  unreadCount: 0,
  loading: false,
  hasMore: true,
  loadFailed: false,
  page: 1,
  limit: 10,
  notificationTemplates: undefined,
  currentProjectId: undefined,
};

// Create the slice
export const appNotificationsSlice = createSlice({
  name: 'appNotifications',
  initialState,
  reducers: {
    // Set the current project context
    setProjectContext: (state, action: PayloadAction<string>) => {
      state.currentProjectId = action.payload;
    },

    // Set pagination limit
    setLimit: (state, action: PayloadAction<number>) => {
      state.limit = action.payload;
    },

    // Set notification templates
    setNotificationTemplates: (state, action: PayloadAction<Partial<NotificationTemplates>>) => {
      state.notificationTemplates = action.payload;
    },

    // Reset notifications (clear all and restart pagination)
    resetNotifications: (state) => {
      state.notifications = [];
      state.page = 1;
      state.hasMore = true;
      state.loading = false;
      state.loadFailed = false;
    },

    // Load more notifications (increment page)
    loadMore: (state) => {
      if (state.hasMore && !state.loading) {
        state.page += 1;
      }
    },

    // Set loading state
    setLoading: (state, action: PayloadAction<boolean>) => {
      state.loading = action.payload;
    },

    // Add new notifications (for pagination)
    addNotifications: (state, action: PayloadAction<{ notifications: UnifiedAppNotification[]; hasMore: boolean; isFirstPage?: boolean }>) => {
      const { notifications, hasMore, isFirstPage = false } = action.payload;

      if (isFirstPage) {
        state.notifications = notifications;
      } else {
        // Prevent duplicates when adding new pages
        const existingIds = new Set(state.notifications.map(n => n.id));
        const newNotifications = notifications.filter(n => !existingIds.has(n.id));
        state.notifications.push(...newNotifications);
      }

      // Update hasMore from pagination metadata
      state.hasMore = hasMore;

      state.loading = false;
      if (isFirstPage) state.loadFailed = false;
    },

    // The first page failed to load: stop the spinner and say so.
    firstPageFailed: (state) => {
      state.loading = false;
      state.loadFailed = true;
    },

    // Mark notification as read locally (optimistic update)
    markAsReadLocally: (state, action: PayloadAction<string>) => {
      const notificationId = action.payload;
      const notification = state.notifications.find(n => n.id === notificationId);
      
      if (notification && !notification.isRead) {
        notification.isRead = true;
        // Decrease unread count
        state.unreadCount = Math.max(state.unreadCount - 1, 0);
      }
    },

    // Mark all notifications as read locally (optimistic update)
    markAllAsReadLocally: (state) => {
      state.notifications.forEach(notification => {
        notification.isRead = true;
      });
      // Set unread count to 0
      state.unreadCount = 0;
    },

    // Set unread count
    setUnreadCount: (state, action: PayloadAction<number>) => {
      state.unreadCount = action.payload;
    },

    // Handle errors by stopping loading
    handleError: (state) => {
      state.loading = false;
    },
  },
  extraReducers: (builder) => {
    // Every hand-rolled slice returns to its initial state on an account
    // change. RTK-Query's cache is handled separately by
    // `baseApi.util.resetApiState()`; this covers what that does not.
    builder.addCase(resetAccountScopedState, () => initialState);
  },
});

// Export actions
export const {
  setProjectContext,
  setLimit,
  setNotificationTemplates,
  resetNotifications,
  loadMore,
  setLoading,
  addNotifications,
  markAsReadLocally,
  markAllAsReadLocally,
  setUnreadCount,
  handleError,
  firstPageFailed,
} = appNotificationsSlice.actions;

// Export reducer
export default appNotificationsSlice.reducer;

// Selectors - use namespaced state for dual-mode support
export const selectAppNotifications = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.notifications;

export const selectUnreadCount = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.unreadCount;

export const selectAppNotificationsLoading = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.loading;

export const selectAppNotificationsLoadFailed = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.loadFailed;

export const selectAppNotificationsHasMore = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.hasMore;

export const selectAppNotificationsPage = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.page;

export const selectAppNotificationsLimit = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.limit;

export const selectNotificationTemplates = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.notificationTemplates;

export const selectCurrentProjectId = (state: { replyke: ReplykeState }) =>
  state.replyke.appNotifications.currentProjectId;