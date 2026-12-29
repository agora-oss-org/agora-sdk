// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — tracks how an external (signedToken) sign-in went:
// externalAuthStatus / externalAuthError (divergence #10).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { createSlice, createAsyncThunk, PayloadAction } from '@reduxjs/toolkit';
import type { ReplykeState } from '../replykeReducers';
import type { AuthUser } from '../../interfaces/models/User';

/**
 * Where an external sign-in (the provider's `signedToken`) stands. Agora addition: the
 * verify request used to fail silently, with `initialized` staying true and no user, so an
 * app could not tell "refused" from "still checking".
 * - "idle": no signed token was given.
 * - "verifying": the token is being checked.
 * - "verified": the server accepted it and the user is signed in.
 * - "failed": it was refused or the request failed; see `externalAuthError`.
 */
export type ExternalAuthStatus = "idle" | "verifying" | "verified" | "failed";

export interface ExternalAuthError {
  message: string;
  /** HTTP status, when the server answered. Absent for a network failure or a timeout. */
  status?: number;
  /** The server's error code (e.g. "auth/external-invalid"), or the transport's (e.g. "ECONNABORTED"). */
  code?: string;
}

export interface AuthState {
  // Token management
  accessToken: string | null;
  refreshToken: string | null;

  // User data (DEPRECATED - moved to userSlice)
  user: AuthUser | null;

  // Loading states
  isAuthenticating: boolean;

  // Initialization
  initialized: boolean;
  signedToken: string | null;

  // External sign-in (signedToken) outcome
  externalAuthStatus: ExternalAuthStatus;
  externalAuthError: ExternalAuthError | null;
}

const initialState: AuthState = {
  accessToken: null,
  refreshToken: null,
  user: null,
  isAuthenticating: false,
  initialized: false,
  signedToken: null,
  externalAuthStatus: "idle",
  externalAuthError: null,
};

const authSlice = createSlice({
  name: 'auth',
  initialState,
  reducers: {
    // Token management
    setTokens: (state, action: PayloadAction<{ accessToken: string | null; refreshToken?: string | null }>) => {
      state.accessToken = action.payload.accessToken;
      if (action.payload.refreshToken !== undefined) {
        state.refreshToken = action.payload.refreshToken;
      }
    },
    clearTokens: (state) => {
      state.accessToken = null;
      state.refreshToken = null;
    },
    
    // User management
    setUser: (state, action: PayloadAction<AuthUser | null>) => {
      state.user = action.payload;
    },

    // Loading states
    setAuthenticating: (state, action: PayloadAction<boolean>) => {
      state.isAuthenticating = action.payload;
    },
    
    // Initialization
    setInitialized: (state, action: PayloadAction<boolean>) => {
      state.initialized = action.payload;
    },
    setSignedToken: (state, action: PayloadAction<string | null>) => {
      state.signedToken = action.payload;
    },
    setExternalAuth: (
      state,
      action: PayloadAction<{ status: ExternalAuthStatus; error?: ExternalAuthError | null }>
    ) => {
      state.externalAuthStatus = action.payload.status;
      state.externalAuthError = action.payload.error ?? null;
    },
    
    // Complete auth reset (for signout)
    resetAuth: (state) => {
      state.accessToken = null;
      state.refreshToken = null;
      state.user = null;
      state.isAuthenticating = false;
      // A signed-out session is no longer "verified"; a new token starts a new check.
      state.externalAuthStatus = "idle";
      state.externalAuthError = null;
      // Keep initialized as it is
    },

    // Individual token setter for compatibility
    setRefreshToken: (state, action: PayloadAction<string | null>) => {
      state.refreshToken = action.payload;
    },
  },
});

export const {
  setTokens,
  clearTokens,
  setUser,
  setAuthenticating,
  setInitialized,
  setSignedToken,
  setExternalAuth,
  resetAuth,
  setRefreshToken
} = authSlice.actions;

// Selectors - use namespaced state for dual-mode support
export const selectAccessToken = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.accessToken;
export const selectRefreshToken = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.refreshToken;
export const selectUser = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.user;
export const selectIsAuthenticating = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.isAuthenticating;
export const selectInitialized = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.initialized;
export const selectExternalAuthStatus = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.externalAuthStatus;
export const selectExternalAuthError = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.externalAuthError;
export const selectSignedToken = (state: { replyke: ReplykeState }) =>
  state.replyke.auth.signedToken;

export default authSlice.reducer;