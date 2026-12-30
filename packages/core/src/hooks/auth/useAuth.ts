// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — signUpWithEmailAndPassword resolves to a
// SignUpResult ({ status: "signed_in" | "confirmation_required" }) instead of void.
// Divergence #10: also returns externalAuthStatus / externalAuthError.
// Divergence #16: sign-up and sign-in reject with SignupsClosedError / AddressBlockedError
// when the server refuses with those codes.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback } from 'react';
import { asProjectRefusal } from '../../errors/restrictionErrors';
import { useReplykeDispatch, useReplykeSelector } from '../../store/hooks';
import {
  selectAccessToken,
  selectRefreshToken,
  selectInitialized,
  selectExternalAuthStatus,
  selectExternalAuthError,
  type ExternalAuthStatus,
  type ExternalAuthError,
  setRefreshToken
} from '../../store/slices/authSlice';
import { 
  signUpWithEmailAndPasswordThunk,
  signInWithEmailAndPasswordThunk,
  signOutThunk,
  changePasswordThunk,
  setPasswordThunk,
  requestNewAccessTokenThunk
} from '../../store/slices/authThunks';
import useProject from '../projects/useProject';

export interface SignUpWithEmailAndPasswordProps {
  email: string;
  password: string;
  name?: string;
  username?: string;
  avatar?: string;
  bio?: string;
  location?: {
    latitude: number;
    longitude: number;
  };
  birthdate?: Date;
  metadata?: Record<string, any>;
  secureMetadata?: Record<string, any>;
  avatarFile?: File | Blob;
  avatarOptions?: any;
  bannerFile?: File | Blob;
  bannerOptions?: any;
}

export interface SignInWithEmailAndPasswordProps {
  email: string;
  password: string;
}

export interface ChangePasswordProps {
  password: string;
  newPassword: string;
}

/**
 * Outcome of a sign-up. With email confirmation enabled the user is created but NOT signed in
 * (`confirmation_required`) — they must click the emailed link, then sign in. With auto-confirm
 * the user is signed in immediately (`signed_in`) and tokens are already in state.
 */
export type SignUpResult =
  | { status: "signed_in"; user: any }
  | { status: "confirmation_required"; email: string };
export interface SetPasswordProps {
  newPassword: string;
}

// Define the interface to match the original useAuth hook
export interface UseAuthValues {
  initialized: boolean;
  /**
   * Where the provider's `signedToken` sign-in stands: "idle" (no token), "verifying",
   * "verified" or "failed". `initialized` alone cannot tell a refused token from a check
   * still under way.
   */
  externalAuthStatus: ExternalAuthStatus;
  /** Why the external sign-in failed; null unless `externalAuthStatus` is "failed". */
  externalAuthError: ExternalAuthError | null;
  accessToken: string | null;
  refreshToken: string | null;
  setRefreshToken: React.Dispatch<React.SetStateAction<string | null>>;
  signUpWithEmailAndPassword: (props: SignUpWithEmailAndPasswordProps) => Promise<SignUpResult>;
  signInWithEmailAndPassword: (props: SignInWithEmailAndPasswordProps) => Promise<void>;
  signOut: () => Promise<void>;
  changePassword: (props: ChangePasswordProps) => Promise<void>;
  setPassword: (props: SetPasswordProps) => Promise<void>;
  /**
   * Rotates the stored refresh token and resolves with the new access token.
   *
   * Always resolves a token or THROWS — including when no project is
   * configured, which every other action on this hook already treats as a
   * thrown error. It used to resolve `undefined` there while every genuine
   * failure threw, so the one value the type still advertised was
   * indistinguishable from a call that simply had nothing to do.
   */
  requestNewAccessToken: () => Promise<string>;
}

export default function useAuth(): UseAuthValues {
  const dispatch = useReplykeDispatch();
  const { projectId } = useProject();

  // Selectors
  const initialized = useReplykeSelector(selectInitialized);
  const externalAuthStatus = useReplykeSelector(selectExternalAuthStatus);
  const externalAuthError = useReplykeSelector(selectExternalAuthError);
  const accessToken = useReplykeSelector(selectAccessToken);
  const refreshToken = useReplykeSelector(selectRefreshToken);

  // Actions
  const handleSignUpWithEmailAndPassword = useCallback(
    async (props: SignUpWithEmailAndPasswordProps) => {
      if (!projectId) {
        throw new Error("No projectId available.");
      }

      const result = await dispatch(signUpWithEmailAndPasswordThunk({
        projectId,
        ...props,
      }));

      if (signUpWithEmailAndPasswordThunk.rejected.match(result)) {
        // Agora: SignupsClosedError / AddressBlockedError, to branch on.
        const refusal = asProjectRefusal(result.error);
        if (refusal) throw refusal;
        throw new Error(result.payload as string);
      }

      return result.payload as SignUpResult;
    },
    [dispatch, projectId]
  );

  const handleSignInWithEmailAndPassword = useCallback(
    async (props: SignInWithEmailAndPasswordProps) => {
      if (!projectId) {
        throw new Error("No projectId available.");
      }

      const result = await dispatch(signInWithEmailAndPasswordThunk({
        projectId,
        ...props,
      }));
      
      if (signInWithEmailAndPasswordThunk.rejected.match(result)) {
        const refusal = asProjectRefusal(result.error);
        if (refusal) throw refusal;
        throw new Error(result.payload as string);
      }
    },
    [dispatch, projectId]
  );

  const handleSignOut = useCallback(async () => {
    if (!projectId) {
      throw new Error("No projectId available.");
    }

    const result = await dispatch(signOutThunk({ projectId }));
    
    if (signOutThunk.rejected.match(result)) {
      throw new Error(result.payload as string);
    }
  }, [dispatch, projectId]);

  const handleChangePassword = useCallback(
    async (props: ChangePasswordProps) => {
      if (!projectId) {
        throw new Error("No projectId available.");
      }

      const result = await dispatch(changePasswordThunk({
        projectId,
        ...props,
      }));
      
      if (changePasswordThunk.rejected.match(result)) {
        throw new Error(result.payload as string);
      }
    },
    [dispatch, projectId]
  );

  const handleSetPassword = useCallback(
    async (props: SetPasswordProps) => {
      if (!projectId) {
        throw new Error("No projectId available.");
      }

      const result = await dispatch(setPasswordThunk({
        projectId,
        ...props,
      }));

      if (setPasswordThunk.rejected.match(result)) {
        throw new Error(result.payload as string);
      }
    },
    [dispatch, projectId]
  );

  const handleRequestNewAccessToken = useCallback(async () => {
    // Throws, like every other action here. Resolving `undefined` on this path
    // was the other half of the ambiguity below: a caller could not tell "there
    // is no project" from "the refresh produced nothing", and the declared
    // `string | undefined` advertised a resolved-undefined that no other path
    // produces any more.
    if (!projectId) {
      throw new Error("No projectId available.");
    }

    const result = await dispatch(requestNewAccessTokenThunk({ projectId }));

    // Guard on the payload, and THROW on failure.
    //
    // This used to return `undefined` for every failure — including a rejected
    // refresh and a stored entry with no refresh token at all — which is
    // indistinguishable from the no-projectId early return above and reads as
    // a successful call that simply had nothing to do. Every other action on
    // this hook throws on failure; this one now agrees with them.
    if (
      requestNewAccessTokenThunk.fulfilled.match(result) &&
      result.payload
    ) {
      return result.payload;
    }

    throw new Error(
      (typeof result.payload === "string" && result.payload) ||
        "Failed to request a new access token"
    );
  }, [dispatch, projectId]);

  const handleSetRefreshToken = useCallback((token: React.SetStateAction<string | null>) => {
    // Handle both direct value and function setter patterns
    if (typeof token === 'function') {
      const currentToken = refreshToken;
      const newToken = token(currentToken);
      dispatch(setRefreshToken(newToken));
    } else {
      dispatch(setRefreshToken(token));
    }
  }, [dispatch, refreshToken]);

  return {
    initialized,
    externalAuthStatus,
    externalAuthError,
    accessToken,
    refreshToken,
    setRefreshToken: handleSetRefreshToken,
    signUpWithEmailAndPassword: handleSignUpWithEmailAndPassword,
    signInWithEmailAndPassword: handleSignInWithEmailAndPassword,
    signOut: handleSignOut,
    changePassword: handleChangePassword,
    setPassword: handleSetPassword,
    requestNewAccessToken: handleRequestNewAccessToken,
  };
}