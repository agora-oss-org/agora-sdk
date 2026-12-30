# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## ⚠️ This is a fork of Replyke — read this first

Agora is a fork of [replyke/monorepo](https://github.com/replyke/monorepo), rescoped to
`@agora-sdk/*` and repointed at an [Agora server](https://github.com/agora-oss-org/agora-server). The
fork's entire value is that its divergence from upstream is **tiny and documented**, which keeps
upstream merges cheap. Before editing, understand the branch model and the sixteen divergences —
full detail is in [SYNCING.md](SYNCING.md); contributor-facing rules are in [CONTRIBUTING.md](CONTRIBUTING.md).

**Branches:**

| Branch | What it is |
|---|---|
| `main` | Mirrors `upstream/main` **verbatim** — original `@replyke/*` names, **no edits**. Never commit fork work here. |
| `agora` | The working branch and repo default. `@agora-sdk/*` scope + the Agora changes. All work and PRs land here. |

**The only things that diverge from upstream — keep edits within these, don't add new fork points (sixteen total):**

1. **Base-URL repoint** (4 files: `core/src/utils/env.ts`, `core/src/config/axios.ts`,
   `core/src/context/chat-context.tsx`, `core/src/hooks/auth/oauthCore.ts` — the OAuth helper
   defaults its `baseUrl` to `getApiBaseUrl()`; the platform `useOAuthSignIn` hooks call into it and
   need no edit). The SDK reads its
   API base URL from the `baseUrl` prop on `ReplykeProvider` via `getApiBaseUrl()` (default
   `http://localhost:4000/v7`), **not** from env-var auto-detection. Everything reads it lazily,
   per-request, so the injected value always wins.
2. **Scope + identifier rename is scripted, not hand-edited** — produced by `./rename-to-agora.sh`
   (idempotent, re-runnable). Two passes: (a) converts both `@replyke/` and `@sublay/` quoted
   imports → `@agora-sdk/`; (b) inverts upstream's sublay rebrand for identifiers —
   `Sublay*`/`sublay*` → `Replyke*`/`replyke*` across `*.ts`/`*.tsx` and file basenames — so agora
   keeps the `Replyke*` convention. When merging upstream, let the script handle all conversions;
   don't rename imports or identifiers by hand.
3. **Auth-flow behavior** (4 files, each carrying a `Modified from original @replyke/core` Apache-2.0
   §4(b) header that must be preserved): `signUpWithEmailAndPassword` resolves to a `SignUpResult`
   union (`signed_in` | `confirmation_required`) instead of `void` (`store/slices/authThunks.ts` +
   `hooks/auth/useAuth.ts`); `useAxiosPrivate` and `useAskContent` refresh on **any HTTP 401 and
   never on a 403**. Upstream refreshes on a *bare* 401/403 (no error `code`), but every Agora
   error carries a `code`, so upstream's test would never fire — don't take it on merge. (Sign-out
   always clearing local state dissolved in the v7.13.5 sync, and the old `useAccountSync` guard in
   v7.4.x — see SYNCING.md "Previously diverged, now dissolved into upstream.")
4. **Entity `include` passthrough** (1 file, with the `Modified from the original @replyke/core source.` header):
   `core/src/hooks/entities/useEntityData.tsx` threads an optional `include` into the single-entity
   fetch hooks so `EntityProvider` can load related data (e.g. the author via `include={["user"]}`).
   Additive; a generic fix to an upstream inconsistency and a strong upstream-PR candidate.
5. **Feed-ranking algorithms** (1 file, with the `Modified from the original @replyke/core source.` header):
   `core/src/interfaces/EntityListSortByOptions.ts` is widened with `"decay"`, `"gravity"`,
   `"wilson"`, and `"bayesian"` sort options plus `rankParams`/`rankAnchor` passthrough scalars.
   Additive and backward-compatible; the server-side counterpart is the Agora ranking engine.
6. **`emailRedirectTo` passthrough** (4 files — `core/src/config/runtime.ts`,
   `store/slices/authThunks.ts`, `hooks/auth/useRequestPasswordReset.ts`,
   `hooks/auth/useSendVerificationEmail.ts`, each carrying/extending the `Modified from the
   original @replyke/core source.` header): the three native-auth email requests send an
   `emailRedirectTo` origin (resolved by `getEmailRedirectTo()`: `AGORA_EMAIL_REDIRECT_TO` env var
   → `window.location.origin` → omitted) so emailed links return to the originating front-end.
   Additive; no `ReplykeProvider` prop by design. See SYNCING.md #6.
7. **`Agora*` public-API aliases** (4 files — `core/src/index.ts` plus the three platform entries
   `react-js`/`react-native`/`expo` `src/index.tsx`): additive re-exports so consumers can write
   `<AgoraProvider>` (and `AgoraIntegrationProvider`, `AgoraState`, `useAgoraSelector`,
   `useAgoraDispatch`). **Aliases, not renames** — internals keep the `Replyke*` convention so
   upstream merges stay clean (renaming the identifiers would conflict on ~880 lines every sync; an
   alias is a handful of isolated EOF lines). Originals stay exported for back-compat. The platform
   entries alias their own AccountManager-injecting `ReplykeProvider` override, shadowing core's
   alias. Do **not** move this into `rename-to-agora.sh` — it's committed code (like the base-URL
   repoint), not a mechanical re-scope. See SYNCING.md #7.
8. **JWT-required reads / transport-layer auth** (4 files, all already diverged): the Agora server
   requires a JWT on **all content routes** (hard sign-in wall; upstream serves reads publicly), so
   auth lives in the shared transport rather than in hooks — ~14 read hooks use the tokenless public
   instance and would 401 even for signed-in users, and migrating them would mean 14 new diverged
   files. The boot gate and the single-flight refresh are **upstream's** since v7.13.5
   (`config/authGate.ts`, `hooks/auth/useAuthGate.ts`, `config/refreshAccessToken.ts`) — don't
   rebuild ours. What is left: `config/runtime.ts` holds a token-getter/refresher registry;
   `config/axios.ts` attaches the token (through upstream's `getAuthorizedToken()`) and retries
   401s once on **both** instances; `initializeAuthThunk` registers the callbacks (covers standard
   AND integration mode); `baseApi` retries once on 401. `/auth/` URLs skip the gate and the
   401-refresh (deadlock + failed-sign-in guards) but **still carry the token** — the server puts
   `requireAuth` on `/auth/change-password` and the account-deletion routes. A request that
   arrives with its own `Authorization` header is never retried by the transport (upstream's push
   reconciliation sends a non-active account's token that way). See SYNCING.md #8.
9. **Upstream bug fixes we carry** (23 upstream files + 5 new, each with the `Modified from the
   original @replyke/core source.` header): generic upstream bugs, not Agora behavior — every one is
   an upstream-PR candidate and dissolves when upstream fixes it. Comment threads: `useReplies`
   sends the entity's id (it never worked without it), keeps a stable hook count, retries a failed
   page and adds `hasMore`/`loadMore()`; `useEntityComments` exposes `updateCommentInTree`;
   `updateComment` updates the tree and resolves to the comment; deleted replies are blanked in
   the parent's `replies` too (`helpers/markCommentAsDeletedInTree.ts`,
   `removeCommentFromTree.ts`, new `updateCommentInTree.ts`). Mentions: four `useUserMentions`
   fixes, and `useEntityList().createEntity` forwards `mentions`, and `images` / `files` (sent
   through `useCreateEntity`'s multipart request). Notifications: a failed first page
   stops `loading` and sets `loadFailed` on `useAppNotifications`. Request interceptors:
   `useAxiosPrivate` installs one pair for all mounts instead of one per mount. Chat:
   `ChatProvider` refreshes the token once and reconnects after a refused handshake
   (`useChatConnection()` reports what is left), empties the chat slice (`resetChat`) when the
   last provider unmounts, refetches the unread summary on `conversation:created`, and carries a
   deleted, removed or edited message into the inbox row and (when hidden) into the copies
   quotes and replies hold (`helpers/hideChatMessage.ts`, new); `createGroup` no longer lists the group twice;
   `useFetchSpaceConversation` returns `loadFailed` / `errorStatus` / `refetch()`.
   Deleting an entity: every delete path takes it out of **all** entity lists in the store
   (`removeEntityFromAllLists`), and the entity context's `deleteEntity` rejects on failure
   and sets the entity to `null` (**breaking**; three upstream test assertions adapted).
   `ConversationProvider` takes `autoMarkRead` / `loadMembers` / `onLeft` and exposes
   `markRead()`, `loadFailed` / `errorStatus` / `refetch()`, `retryMessage()` and
   `discardFailedMessage()`; after a reconnect it reads the loaded messages again
   (`useResyncChatMessages`, new → `reconcileMessages`) instead of only newer ones;
   `useSendMessage` accepts a `localId` to retry with (`useFailedMessages`,
   `helpers/pendingChatSends.ts`, both new). Agora-only tests live in `*.agora.test.ts(x)`
   files. See SYNCING.md #9.
10. **External sign-in status** (3 files — `store/slices/authSlice.ts`, `authThunks.ts`,
    `hooks/auth/useAuth.ts`): `useAuth()` returns `externalAuthStatus` / `externalAuthError`, so an
    app can tell a refused `signedToken` from one still being checked. Additive. See SYNCING.md #10.
11. **Default request timeout** (4 files, all already diverged — `config/runtime.ts`,
    `config/axios.ts`, `store/api/baseApi.ts`, `core/src/index.ts`): requests time out after 30
    seconds (`setRequestTimeout(ms)` / `getRequestTimeout()`; uploads exempt; a request's own
    `timeout` wins). See SYNCING.md #11.
12. **Unread-count badge hook** (new `hooks/app-notifications/useUnreadAppNotificationsCount.ts` +
    export lines in `hooks/app-notifications/index.ts` and `core/src/index.ts`): `{ unreadCount,
    refresh }` for a badge, without loading the notification list. Additive. See SYNCING.md #12.
13. **Space membership from `membership/me`** (3 files — `hooks/spaces/useSpaceData.tsx`,
    `hooks/spaces/useSpacePermissions.tsx`, `interfaces/models/Space.ts`): upstream computes the
    space permission flags from `space.memberPermissions`, which the Agora server does not send
    with a space, so every flag read "not a member". When the field is absent `useSpaceData` asks
    `GET /spaces/:id/membership/me` once. Also adds `membershipLoading`, `isRejected`,
    `errorStatus` and `refresh()`; `joinSpace` / `leaveSpace` now reject on failure
    (**breaking**). Goes away if the server sends `memberPermissions`. See SYNCING.md #13.
14. **Reported-message files** (new `hooks/reports/useFetchReportFile.ts` + export lines in
    `hooks/reports/index.ts` and `core/src/index.ts`): downloads one file of a reported chat
    message as a `Blob` from `GET /reports/:id/files/:fileId`; `ReportWithFiles` types the
    `files` the Agora server adds to a moderated report. Additive. See SYNCING.md #14.
15. **The `hug` reaction** (3 files — `interfaces/models/Reaction.ts`,
    `interfaces/EntityListSortByOptions.ts`, `hooks/comments/useCommentSectionData.tsx`): the
    Agora server accepts a ninth reaction type, `hug`. `ReactionCounts.hug` is **optional**
    (an older server does not send it; a required key would break upstream's eight-key test
    literals). Upstream's unbuilt `js` / `node` copies are not touched. See SYNCING.md #15.
16. **Restrictions and appeals** (4 new files — `interfaces/models/Restriction.ts`,
    `errors/restrictionErrors.ts`, `helpers/restrictionState.ts`,
    `hooks/restrictions/useRestrictions.ts`; newly headed `errors/SuspendedError.ts` and
    `hooks/user/useUser.ts`; additions in `config/axios.ts`, `store/api/baseApi.ts`,
    `context/chat-context.tsx`, `authThunks.ts`, `useAuth.ts`, `core/src/index.ts`).
    `SuspendedError` gains optional `kind` / `restrictionId` / `category`; `useRestrictions()`
    reads `GET /restrictions/me` and posts appeals (a 404 = unsupported, derive from
    `AuthUser.suspensions`); `useUser()` gains `isLocked` / `restriction`; sign-up and sign-in
    reject with `SignupsClosedError` / `AddressBlockedError`. The restriction state is a
    **module-level store, not a Redux slice**, and holds the lock: once the server answers
    "locked", both transports reject locally (except `/auth/` and `/restrictions/`), the
    chat socket stays closed, and one probe request every 30 s clears it. Must degrade to
    upstream behaviour against a server without any of it. See SYNCING.md #16.

A bug fix in a stock upstream file **is** a new fork point: give the file the header, record it under
SYNCING.md #9 (or a new number if it is not an upstream bug), and tag its CHANGELOG bullet.

The auth files (#3) are the likely merge-conflict spots if upstream refactors auth — re-apply by
hand, preserve upstream's surrounding logic, and keep the headers.

## Development commands

This is a [pnpm](https://pnpm.io) 11 workspace monorepo (`packageManager` pins the version).
`pnpm-workspace.yaml` lists only the four published packages: upstream's other packages (`cli`,
`js`, `node`, `ui-core-*`) plus `docs/`, `registry/` and `playground/` sit in the tree untouched
and are **not** installed, built, renamed or published here — see SYNCING.md "Upstream code we
carry but do not build". Leave them byte-identical to upstream.

- `pnpm install` — install
- `pnpm run build-all` — build all four published packages in dependency order (core → react-js →
  react-native → expo); each compiles to both ESM (`dist/esm`, `tsconfig.esm.json`) and CJS
  (`dist/cjs`, `tsconfig.cjs.json`)
- `pnpm --filter @agora-sdk/core run build` — build a single package while iterating
- `pnpm run typecheck` — `tsc --noEmit` at the root (CI runs install → build-all → typecheck →
  test on pushes/PRs to `agora`)

`pnpm --filter @agora-sdk/core run test` runs the core vitest suite (jsdom); `pnpm run test` runs
every package's. There is no linter wired up.

> ⚠️ **Before adding tests or touching the build/packaging, read
> [docs/KNOWN_ISSUES.md](docs/KNOWN_ISSUES.md).** The published `@agora-sdk/*` packages are
> **bundler-only** — they are *not* importable by Node's native ESM/CJS loader (extensionless ESM
> specifiers; CJS output under `"type":"module"` with no `dist/cjs/package.json` marker; no `exports`
> map). This is inherited from upstream Replyke and **deliberately not fixed** (fixing it is a huge
> delta against the sync model, and an `exports` map would risk breaking existing consumers). It does
> **not** block in-repo tests: a Vite/vitest runner transforms source, so testing a package's own
> `src` works — only importing another `@agora-sdk/*` package *by name* needs an alias-to-source or
> `deps.inline` in the test config. Never "fix" the packaging to make a test pass.

### Releases

`scripts/release.sh` (via `pnpm run patch` / `minor` / `major`) bumps all four `@agora-sdk/*`
packages in lockstep, commits, tags `vX.Y.Z`, and pushes to `origin` + `github`. **Pushing the
`v*` tag triggers `.github/workflows/publish.yml`**, which verifies the tag matches
`@agora-sdk/core`'s version, builds, and publishes to npm. The release script requires a clean
tree. (`publish-prod` / `publish-beta` exist for manual publishing, but the tag-driven flow is
canonical.)

## Changelog discipline

This repo keeps a [`CHANGELOG.md`](CHANGELOG.md) in [Keep a Changelog](https://keepachangelog.com/)
format, documenting how `@agora-sdk/*` diverges from upstream.

**You MUST keep it current.** After any code, config, or build change, add a bullet under
`## [Unreleased]` in the right group (`Added` / `Changed` / `Fixed` / `Removed`) in the same commit.
Mark divergences from upstream and cross-reference SYNCING.md. When a release is cut, `[Unreleased]`
entries are renamed to the new version and a fresh empty `[Unreleased]` section is started.

## Architecture

The repo ships **four published packages** (all currently `2.4.0`; internal refs via `workspace:*`):

| Package | Role |
|---|---|
| `@agora-sdk/core` | All hooks, context providers, types, store, and config — the bulk of the SDK; platform-agnostic (React + RN) |
| `@agora-sdk/react-js` | Web: re-exports core + web token storage (localStorage) and OAuth |
| `@agora-sdk/react-native` | Bare RN: re-exports core + Keychain token management |
| `@agora-sdk/expo` | Expo: re-exports core + SecureStore token management |

> Upstream's `packages/cli`, `js`, `node` and `ui-core-react-{js,native}` are in the tree but are
> **not built or published** — the fork ships only the headless React API/hooks layer.

### The model: providers + hooks

State flows through React Context providers, consumed via hooks. Code keeps the `Replyke*`
identifier convention (the npm scope is `@agora-sdk/*`; `rename-to-agora.sh` inverts both the
upstream `@sublay/*` scope and the `Sublay*`/`sublay*` identifier rebrand). Key providers (in
`core/src/context/`): `ReplykeProvider` (root — project config, `baseUrl`, auth token),
`EntityProvider` / `EntityListProvider` (single entity / filtered+sorted collections),
`CommentSectionProvider`, `AuthProvider`, `ListsProvider`, plus chat/space/conversation contexts.

The usage flow: wrap in `ReplykeProvider` → define content with `EntityProvider` → use feature
hooks (e.g. `useEntityList`, comments, votes, follows). All features follow the same provider +
hooks pattern over the REST API.

### Base-URL runtime (the #1 divergence, in code)

`core/src/config/runtime.ts` holds the API base URL in a mutable singleton
(`setApiBaseUrl()` / `getApiBaseUrl()` / `getSocketUrl()`), set synchronously by the provider on
render before any request fires. `config/axios.ts` stamps `baseURL` via a request interceptor;
`store/api/baseApi.ts` uses a dynamic `fetchBaseQuery`; the chat socket, OAuth hook, and
`useAskContent` all resolve the URL at call time. Never reintroduce an eager `BASE_URL` constant
(upstream's `config/axios.ts` exports one; ours deliberately does not).

## Related repos

- **Server:** [agora-oss-org/agora-server](https://github.com/agora-oss-org/agora-server) — the API this SDK targets
- **AI tooling:** [agora-oss-org/agora-plugins](https://github.com/agora-oss-org/agora-plugins) — the
  Claude Code plugin/skill (`agora:sdk`) that teaches agents to build on this SDK; it was extracted
  out of this repo to keep the fork clean
