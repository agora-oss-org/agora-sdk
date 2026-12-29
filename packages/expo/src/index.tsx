import React from "react";
import {
  ReplykeProvider as OriginalReplykeProvider,
  ReplykeIntegrationProvider as CoreReplykeIntegrationProvider,
} from "@agora-sdk/core";

// Re-export all exports from @agora-sdk/core
export * from "@agora-sdk/core";
import AccountManager from "./AccountManager";

// Expo-specific OAuth hook (system browser + deep-link return)
export { default as useOAuthSignIn, type UseOAuthSignInReturn } from "./hooks/useOAuthSignIn";

// Expo-specific PushTokenAdapter (expo-notifications)
export { expoPushTokenAdapter } from "./PushTokenAdapter";

// Override ReplykeProvider
export const ReplykeProvider: React.FC<{
  projectId: string;
  signedToken?: string | null | undefined;
  /** Agora server base URL incl. /v7 (e.g. https://host/v7). Defaults to http://localhost:4000/v7.
   *  Agora divergence #1: forwarded to core's provider, as the web package does. Without it a
   *  native app had no way to leave the localhost default (there is no public setter). */
  baseUrl?: string;
  children: React.ReactNode;
}> = ({ projectId, signedToken, baseUrl, children }) => {
  return (
    <OriginalReplykeProvider projectId={projectId} signedToken={signedToken} baseUrl={baseUrl}>
      <>
        <AccountManager />
        {children}
      </>
    </OriginalReplykeProvider>
  );
};

// Override ReplykeIntegrationProvider to inject AccountManager.
//
// Core's version is re-exported untouched by `export * from "@agora-sdk/core"`
// above, and an explicit local export shadows a star export — the same shape
// this file already uses for `ReplykeProvider`.
//
// Without this, integration mode persists NOTHING: `AccountManager` carries the
// platform's storage adapter, so core cannot mount one itself, and the account
// map stayed memory-only for the whole session. (Core's provider already waits
// a microtask for an `AccountManager` to register and blocks on its ready
// signal — machinery that only makes sense if one were expected to arrive.)
// It matters more now that the same map carries `pushEnabled` and the device
// identifier, both of which are meant to be durable.
export const ReplykeIntegrationProvider: React.FC<{
  projectId: string;
  signedToken?: string | null;
  /** Agora divergence #1: forwarded to core's provider, like `ReplykeProvider` above. */
  baseUrl?: string;
  children: React.ReactNode;
}> = ({ projectId, signedToken, baseUrl, children }) => {
  return (
    <CoreReplykeIntegrationProvider
      projectId={projectId}
      signedToken={signedToken}
      baseUrl={baseUrl}
    >
      <>
        <AccountManager />
        {children}
      </>
    </CoreReplykeIntegrationProvider>
  );
};
// Agora divergence #7: additive alias so Expo consumers can write <AgoraProvider>.
// Points at the local override (with AccountManager), shadowing core's alias.
// See CLAUDE.md / SYNCING.md #7.
export const AgoraProvider = ReplykeProvider;
export const AgoraIntegrationProvider = ReplykeIntegrationProvider;
