# Syncing with upstream Replyke

This is a fork of [replyke/monorepo](https://github.com/replyke/monorepo), repointed at an
[Agora](../agora) server and rebranded to the `@agora-sdk/*` scope. This doc keeps pulling
upstream's improvements painless.

## Remotes & branches

| | |
|---|---|
| `upstream` | `github.com/agora-oss-org/agora-sdk` — tracks upstream (mirrors sublay) main; read-only for us |
| `origin` | private mirror (`git.rso`) |
| `github` | public mirror (`github.com/agora-oss-org/agora-sdk`) |
| **`main`** | mirrors `upstream/main` verbatim — **keep upstream's names (now `@sublay/*`, formerly `@replyke/*`), no edits** |
| **`agora`** | our working branch — `@agora-sdk/*` scope + the base-URL repoint. Pushed to `origin` + `github`. |

## What diverges from upstream (sixteen things)

1. **Base-URL repoint** — committed code on `agora`, 4 files:
   `core/src/utils/env.ts` (`getApiBaseUrl()` default), `core/src/config/axios.ts`
   (`BASE_URL = getApiBaseUrl()`), `core/src/context/chat-context.tsx` (socket fallback via
   `getSocketUrl()`), and `core/src/hooks/auth/oauthCore.ts` (the OAuth `requestOAuthAuthorizationUrl`
   defaults `baseUrl` to `getApiBaseUrl()` instead of upstream's hardcoded `api.sublay.io` host —
   carries a `Modified from original @replyke/core` header). The platform OAuth hooks
   (`react-js`/`expo` `useOAuthSignIn`) call into `oauthCore`, so they inherit the repoint and need
   no edit of their own. Everything else derives from `getApiBaseUrl()`. `env.ts` additionally
   carries a `declare const process` guard (adopted from upstream during the sublay-rebrand sync) so
   the `typeof process` checks typecheck without `@types/node`.
2. **Scope + identifier rename** — *not* hand-edited; produced by `./rename-to-agora.sh`
   (idempotent, re-runnable). Two passes:
   - **Scope**: converts both `@replyke/` and `@sublay/` quoted imports → `@agora-sdk/`. Upstream
     rebranded `@replyke/*` → `@sublay/*` (merged into `agora` via `-s ours`, content declined).
   - **Identifiers** (added in the v7.6.2 sync): the sublay rebrand also renamed internal
     identifiers (`ReplykeProvider` → `SublayProvider`, `useReplykeSelector` → `useSublaySelector`,
     the `replyke` Redux reducer key, the `replyke-*` context files, etc.). The script inverts that
     half — `Sublay` → `Replyke` / `sublay` → `replyke` across `*.ts`/`*.tsx` and file basenames,
     running after the scope pass. Agora keeps the `Replyke*` convention.
   Keeping both passes scripted is what makes upstream merges mechanical. Note: the script skips
   pure `//`-comment lines for the lowercase rule, so agora comments that reference the real
   `api.sublay.io` host or the "sublay rebrand" history are intentionally preserved.
3. **Auth-flow behavior** — hand edits in 4 files, each marked with a `Modified from original
   @replyke/core` header (Apache-2.0 §4(b)):
   - `core/src/store/slices/authThunks.ts` + `core/src/hooks/auth/useAuth.ts`:
     `signUpWithEmailAndPassword` resolves to a **`SignUpResult`** (`{ status: "signed_in" }` |
     `{ status: "confirmation_required", email }`) instead of `void`, so the UI can show a
     "check your email" state when the Agora server requires email confirmation. The new
     `SignUpResult` type is re-exported from `core/src/hooks/auth/index.ts` and `core/src/index.ts`.
   - `core/src/config/useAxiosPrivate.ts` + `core/src/hooks/search/useAskContent.ts`: the
     reactive refresh triggers on **any HTTP 401 and never on a 403**. Since v7.13.5 upstream
     refreshes on a *bare* 401 or 403 — one whose body has no error `code` — because its auth
     middleware answers with an empty body. **Every Agora error carries a `code`** (the 401 for an
     expired access token is `auth/unauthorized`), so upstream's test would never fire here, and an
     Agora **403** is a genuine authorization denial (members-only spaces, ownership/operator
     gates) that a refresh cannot fix. Upstream's `SuspendedError` branch (a typed rejection for a
     `user/suspended` 403) is kept as-is. **Don't take upstream's bare-401/403 condition when
     merging** — on Agora it silently disables token refresh.
   - (Sign-out always clearing local state was part of this item until the v7.13.5 sync — see
     "Previously diverged, now dissolved into upstream.")

   Unlike #1 and #2, these are genuine behavioral forks from upstream and the **likely
   merge-conflict spots** if upstream refactors auth — re-apply them by hand, preserving upstream's
   surrounding logic, and keep the `Modified from original` headers. (Server-side counterpart:
   `/auth/sign-up` returns `{ status: "confirmation_required" }`, documented in the Agora server's
   `docs/MANIFEST.md`.)
4. **Entity `include` passthrough** — hand edit in 1 file, marked with a `Modified from original
   @replyke/core` header:
   - `core/src/hooks/entities/useEntityData.tsx`: accepts an optional `include`
     (`EntityIncludeParam`) and forwards it to the single-entity fetch hooks (`useFetchEntity`,
     `useFetchEntityByForeignId`, `useFetchEntityByShortId` — which already accept it), so
     `EntityProvider` can load related data such as the entity author (`include={["user"]}`) on a
     detail view, matching the entity-list and comment-section hooks. `include` is also folded into
     the fetch cache key so changing it re-fetches. Additive and backward-compatible.

   This is a generic fix to an inconsistency in upstream Replyke itself (the fetch hooks already take
   `include`; only `useEntityData` failed to thread it). **Strong upstream-PR candidate** — if
   contributed to Replyke it dissolves on the next merge.
5. **Feed-ranking algorithms** — hand edit in 1 file, marked with a
   `Modified from the original @replyke/core source.` header:
   - `core/src/interfaces/EntityListSortByOptions.ts`: widened with `"decay"` (true exponential
     half-life), `"gravity"` (HN), `"wilson"` (confidence), `"bayesian"` (shrunk mean) sort options —
     the existing `top`/`hot`/`new`/`controversial`/`metadata.*` are unchanged. `fetchEntities`
     gained optional pass-through scalars `rankParams` (JSON string of numeric tunables),
     `rankAnchor` (pins the decay clock across paginated requests), and `rerank` (opt into the
     server's re-rank webhook). Additive and backward-compatible. The server-side counterpart is
     documented in the Agora server's `docs/MANIFEST.md`.
6. **`emailRedirectTo` on native-auth email requests** — hand edits in 4 files;
   `useRequestPasswordReset.ts` and `useSendVerificationEmail.ts` newly carry the
   `Modified from the original @replyke/core source.` header, `runtime.ts` and `authThunks.ts`
   already had one (extended):
   - `core/src/config/runtime.ts`: new `getEmailRedirectTo()` — resolves the
     `AGORA_EMAIL_REDIRECT_TO` env var (via `getEnvVar`, so `VITE_`/`REACT_APP_` prefixed) →
     `window.location.origin` → `undefined`.
   - `core/src/store/slices/authThunks.ts` (sign-up, both JSON and FormData bodies),
     `core/src/hooks/auth/useRequestPasswordReset.ts`, and
     `core/src/hooks/auth/useSendVerificationEmail.ts`: each sends `emailRedirectTo` when a value
     resolves and **omits the field entirely** otherwise, so the server falls back to its
     `AUTH_EMAIL_LINK_BASE`. Lets each front-end of a multi-front-end deployment get email links
     (confirmation / password reset) that point back at itself. Additive and backward-compatible —
     old servers ignore the field. Deliberately **no** `ReplykeProvider` prop, to keep the provider
     files clean for upstream merges; the server-side counterpart (validation against
     `AUTH_EMAIL_LINK_ALLOWED_ORIGINS`, `400 auth/email-redirect-not-allowed` on mismatch) is
     documented in the Agora server's `docs/MANIFEST.md`.
7. **`Agora*` public-API aliases** — hand edits in 4 files (additive; `core/src/index.ts` extended
   its existing `Modified from original @replyke/core` header, the platform entries carry an inline
   `Agora divergence #7` note):
   - `core/src/index.ts`: an EOF block re-exports `ReplykeProvider as AgoraProvider`,
     `ReplykeIntegrationProvider as AgoraIntegrationProvider`, `ReplykeState as AgoraState`,
     `useReplykeSelector as useAgoraSelector`, `useReplykeDispatch as useAgoraDispatch`.
   - `packages/{react-js,react-native,expo}/src/index.tsx`: each adds
     `export const AgoraProvider = ReplykeProvider`, pointing at that package's own
     AccountManager-injecting `ReplykeProvider` override, so the platform `AgoraProvider` shadows
     core's re-export and carries the account glue.

   **Aliases, not renames — this is the whole point.** Renaming the `Replyke*` identifiers to
   `Agora*` would make every provider/hook/type identifier line diverge from upstream and conflict on
   each merge (~880 sites); an alias is a handful of isolated, additive lines that never collide. The
   `Replyke*` originals stay exported for back-compat. Because it's committed code, it lives on the
   `agora` branch like the base-URL repoint — **not** in `rename-to-agora.sh`, which only does the
   mechanical scope/identifier re-scope of upstream's names. On merge, these EOF/append blocks are
   very unlikely to conflict; if upstream restructures the entry files, re-apply the aliases by hand.

8. **JWT-required reads (transport-layer auth)** — hand edits in 4 files, all already diverged
   (`config/runtime.ts`, `config/axios.ts`, `store/slices/authThunks.ts`, `store/api/baseApi.ts`).
   It was 7 files until the v7.13.5 sync, when upstream's own auth gate took over the boot latch
   and the single-flight refresh (below). The Agora server requires a valid JWT on **all content routes** (hard
   sign-in wall — upstream Replyke serves reads publicly); its anonymous surface is just the
   pre-sign-in door (`/auth/*`, the OAuth entry points, and the `/projects/lean` provider
   bootstrap). Spec: `docs/superpowers/specs/2026-07-17-jwt-required-reads-design.md`.

   **Why upstream serves reads publicly — and why we never will.** Replyke's product is the
   embeddable comment section: a reader lands on a blog, reads the discussion, and decides whether
   to join. Anonymous reading *is* their value proposition — which is why ~14 read hooks use the
   tokenless public instance, and why the server treats a garbage token as anonymous rather than
   rejecting it. None of that is an oversight to be tidied up; it's load-bearing for them.

   Agora is a private community, by design. No anonymous reading of anything — entities, spaces,
   comments, reactions, profiles, follower lists. No SEO, no link previews, no reading before you
   have an account. That is the product, not a cost it pays. (Lurking is fine — make an account and
   lurk all you like. What's excluded is the anonymous reader, not the passive one.)
   **This divergence is permanent and must never be "fixed" toward upstream.** At every sync
   upstream's version will look simpler, cleaner, and more correct; taking it would silently make
   the whole platform public. If reads should ever open up for some surface, that decision belongs
   in the *server's* `AUTH_WALL_ALLOWLIST`, not here — the SDK just sends the token; the server
   decides who may read without one.

   Why it's at the transport layer rather than per-hook: ~14 read hooks use the **public** axios
   instance, which never sent an `Authorization` header. Under the auth wall they'd 401 *even for
   signed-in users*. Migrating them to `useAxiosPrivate` would have created 14 new permanently-
   diverged files paid for on every sync. It's also **safe against upstream drift**: anonymous
   reading being core to Replyke means upstream will keep *adding* public-instance read hooks, and
   every one lands under these interceptors automatically. Per-hook migration would import a new
   untokened hook on every sync — a bug that only surfaces in production. A few shared transport
   files cover every hook at once.
   **What upstream now does for us (v7.13.5).** Upstream built its own request-path auth gate:
   `config/authGate.ts` (a boot gate armed in provider render by `hooks/auth/useAuthGate.ts`,
   opened when the store's `auth.initialized` flips, with a 5-second ready timeout; it also
   rotates a near-expiry token *before* the request leaves) and `config/refreshAccessToken.ts`
   (one process-wide single-flight refresh). It also stopped sending `"Bearer null"`. Our own
   boot latch (`armAuthLatch`/`markAuthSettled`/`whenAuthSettled`) and single-flight in
   `runtime.ts`, and the latch-arming in the two provider files, **dissolved into those** — see
   "Previously diverged" below. What is left is only what upstream, serving reads publicly, has no
   reason to do:
   - `core/src/config/runtime.ts`: the transport registry — `registerAccessTokenGetter` /
     `getAccessToken` and `registerTokenRefresher` / `hasTokenRefresher` / `getTokenRefresher`.
     A module singleton rebound on every `initializeAuthThunk`, so two providers with different
     `projectId`s on one page share one refresher — last to initialize wins for both.
   - `core/src/config/axios.ts`: module-level `withAuthTransport` on **both** instances. The
     request side attaches the token through upstream's `getAuthorizedToken()` (so boot-time
     requests wait at the gate and get the token that *arrived*); the response side retries once
     on 401 through upstream's `refreshAccessToken()` with the registered refresher. `/auth/` URLs
     skip the **gate** (the boot refresh flows through the public instance before the gate opens)
     and the **401-refresh** (a failed sign-in's 401 must never trigger a refresh), but still
     **carry the token**: the server puts `requireAuth` on `/auth/change-password`,
     `/auth/request-account-deletion` and `/auth/confirm-account-deletion`. Known limitation:
     because the 401-refresh guard is a blanket `/auth/` match, those routes get the token but not
     refresh-and-retry.
     **A request that arrives with its own `Authorization` header is never retried here.**
     Upstream's push reconciliation (`hooks/push/reconcilePushBindings.ts`) sends a *non-active*
     account's token over the public instance; retrying it with a refreshed token would re-send
     it as the active account and bind the device to the wrong user. (On `axiosPrivate` that same
     rule hands the retry to `useAxiosPrivate`'s own handler, which attached the header.)
   - `core/src/store/slices/authThunks.ts`: `initializeAuthThunk` registers the getter/refresher
     (covers standard AND integration mode). The gate opens off `setInitialized(true)` in its
     `finally`, which is upstream's.
   - `core/src/store/api/baseApi.ts`: `dynamicBaseQuery` retries once on 401 (RTK Query has no
     reactive refresh of its own). Its `prepareHeaders` is upstream's gate-aware one.
   - `core/src/config/useAxiosPrivate.ts`: nothing of #8 is left here — only the 401 rule of #3.

   Server counterpart: the Agora server replaces its group-wide `optionalAuth` with an `authWall`
   middleware — private by default, fail closed, mounted at `apps/api/src/routes/index.ts`
   (`project.use("*", resolveProject, authWall)`). Its `AUTH_WALL_ALLOWLIST`
   (`packages/core/src/middleware/auth.ts`) is the API's entire anonymous surface: the `/auth/`
   prefix plus `/oauth/authorize`, `/oauth/callback`, `/projects/lean`,
   `/push-notifications/vapid-public-key`, and a dev-only signing stub. Note the wall allowlists
   `/auth/` wholesale, but its **authed members keep their inner `requireAuth`** — which is exactly
   why the SDK sends the token to `/auth/` routes (see the `axios.ts` bullet above). As of this
   writing that server work lives on the agora-server repo's `feat/auth-wall` branch (not yet
   merged into `root`) — server design: `docs/superpowers/specs/2026-07-17-auth-wall-private-by-
   default-design.md` in the server repo.

   **Don't drop the interceptors when merging upstream** — upstream will keep assuming public reads,
   and nothing in their code will look wrong. The failure mode is silent: reads simply 401.

9. **Upstream bug fixes we carry** — hand edits in 23 upstream files plus 5 new files, each marked
   with a `Modified from the original @replyke/core source.` header (`entityListsApi.ts` already
   had one, extended; the new file carries a "New in the Agora fork" note). These are generic bugs
   in upstream itself, not Agora behavior: every one is an **upstream-PR candidate**, and each
   dissolves on the sync after upstream fixes it — take upstream's version then, as with the
   entries under "Previously diverged" below.
   - **Comment threads** (6 files):
     - `core/src/hooks/comments/useReplies.tsx`: sends the entity's id with every reply fetch
       (the server refuses `parentId` alone with `400 comments/missing-entity-id`, so the hook
       never worked); all hooks run before the "comment not in the tree" return (the effect used
       to sit after it, so the hook count changed between renders); `entityCommentsTree` is read
       with `?.` so the hook survives outside a `CommentSectionProvider`; a failed page is asked
       for again; adds `hasMore` and `loadMore()`. This file is restructured, not patched — the
       **likeliest conflict in this group** if upstream touches it. Original report:
       `docs/BUG_REPORT.md`.
     - `core/src/hooks/comments/useEntityComments.tsx`: exposes `updateCommentInTree`. (Its
       other fix — `loadMore` sending `include` past page 1 — was made upstream in v7.13.5 and
       dissolved.)
     - `core/src/hooks/comments/useCommentSectionData.tsx`: `updateComment` puts the server's
       answer into the tree (upstream only logs "Implement!") and resolves to
       `Comment | undefined` instead of `void`; `commentTooShortCallback` is called with `?.()`.
     - `core/src/helpers/markCommentAsDeletedInTree.ts`: also blanks the copy of a reply held in
       its parent's `replies`, which is what `useReplies` returns.
     - `core/src/helpers/removeCommentFromTree.ts`: returns the tree unchanged for a comment that
       is not in it, and tolerates a parent that is already gone.
     - `core/src/helpers/updateCommentInTree.ts` (**new file**, no upstream counterpart): merges
       an edited comment into both places the tree holds it, keeping `user` and `userReaction`,
       which the server's update answer omits.
   - **Mentions** (4 files):
     - `core/src/hooks/users/useUserMentions.tsx`: a mention is detected after any whitespace,
       not only a space; `handleMentionClick` replaces the word at the cursor and returns the new
       cursor position (was `void`); a mention edited out of the content is dropped; users with
       no username are not suggested.
     - `core/src/hooks/entity-lists/useEntityList.ts`, `useEntityListActions.ts` and
       `core/src/store/api/entityListsApi.ts`: the list's `createEntity` forwards `mentions`, as
       the standalone `useCreateEntity` already does.
   - **Uploads on a list's create** (2 files, both already diverged just above):
     - `core/src/hooks/entity-lists/useEntityListActions.ts` and `useEntityList.ts`: the
       list's `createEntity` takes `images` and `files`, as the standalone `useCreateEntity`
       does. Upstream's list create is a JSON mutation and drops them, so a post with pictures
       could not be put in a list. When either holds a file, `useEntityListActions` calls
       `useCreateEntity` (untouched, so the multipart form is built in one place), invalidates
       the tags the mutation would have, and adds the returned entity to the list. Without
       uploads it is the JSON mutation as before. The upload goes through the axios client,
       so it has no default timeout (#11). Asked for in
       `docs/superpowers/specs/2026-12-30-post-images-sdk-changes.md`; tests in
       `useEntityListActions.agora.test.tsx`.
   - **Deleting an entity** (1 newly headed file, 2 already diverged):
     - `core/src/store/slices/entityListsSlice.ts`: new `removeEntityFromAllLists({ entityId })`
       reducer. Upstream's `removeEntity` takes the entity out of the one list named, so the
       same post stayed in the other lists in the store (a feed, a space's posts, a profile)
       until their next load.
     - `core/src/hooks/entity-lists/useEntityListActions.ts`: `deleteEntity` dispatches it
       instead of `removeEntity` (`useEntityList().deleteEntity` goes through it).
     - `core/src/hooks/entities/useEntityData.tsx` (so `EntityProvider` / `useEntity()`):
       `deleteEntity` **rejects** when the request fails and leaves the entity as it was
       (upstream logs and resolves, so a refused delete looked done); on success the entity
       becomes `null` — "gone" — where upstream set `undefined`, which reads as "loading";
       it dispatches `removeEntityFromAllLists` and invalidates the list cache tags as the
       list delete does; and it does not load the deleted entity again (upstream's fetch
       effect put it back from its cache when the hook was given an id). **Breaking** for a
       caller that relied on the resolve or on `undefined`. Three assertions in upstream's
       `useEntityData.test.tsx` / `entity-context.test.tsx` are adapted to this (marked
       `Agora:`); the rest is in `useEntityData.agora.test.tsx` and
       `useEntityListActions.agora.test.tsx`.
   - **Notifications** (3 files):
     - `core/src/hooks/app-notifications/useAppNotificationsActions.ts`,
       `core/src/store/slices/appNotificationsSlice.ts` and
       `core/src/hooks/app-notifications/useAppNotifications.ts`: a failed first page used to
       leave `loading` true for good and raise an unhandled promise rejection. The slice gains
       `loadFailed` state, a `firstPageFailed` action and a selector; the actions hook dispatches
       it on failure; `useAppNotifications` returns `loadFailed` and catches the rejection in its
       initial-load effect.
   - **Request interceptors** (1 file, already diverged under #3):
     - `core/src/config/useAxiosPrivate.ts`: one interceptor pair on the shared `axiosPrivate`
       client for any number of mounts. Upstream adds a pair per mount, and most hooks call this
       one, so a screen of list items stacked dozens of pairs that every request and every
       failure ran through; only the first did anything. The pair is installed by the first
       mount and ejected by the last, and reads the token and the refresher from a module-level
       `latest` record that every mount keeps current. The interceptor bodies are upstream's
       (plus the 401 rule of #3), moved out of the effect into `install()` — on a sync, take
       upstream's changes to the bodies and keep the mount counting around them.
   - **Chat** (10 files plus 4 new; `chat-context.tsx` and `core/src/index.ts` already diverged). Found by
     the server's chat-contract audit (`docs/superpowers/specs/2026-12-30-chat-server-handoff.md`)
     and by the first app Chat tab (`docs/superpowers/specs/2026-12-30-chat-tab-sdk-changes.md`).
     - `core/src/context/chat-context.tsx`, five fixes, all additions:
       - A `connect_error` handler. socket.io-client retries a network failure by itself but
         stops for good when the server refuses the handshake, which is what an expired token
         on an idle phone gets — upstream has no handler, so the socket stayed down. The
         handler refreshes the access token once (the registered refresher of #8, through
         upstream's single-flight `refreshAccessToken`), sets it on the socket and connects
         again. If that does not help it stops and reports the server's reason. Reported
         through a second context, read with the new `useChatConnection()` →
         `{ connected, connectionError, reconnect }`; `ChatContextValue` is left as upstream's,
         so code that builds one by hand still compiles.
       - The chat slice is emptied (`resetChat`) when the **last** mounted `ChatProvider`
         unmounts. The store is one per app, so a provider mounted later started with the
         earlier one's messages. Counted at module level, so a provider still on screen
         behind another keeps its state.
       - `conversation:created` schedules the unread-summary refetch: someone added to a
         conversation that already has messages got the row and a total that missed them.
       - A message's words are held in more places than the message, and upstream's
         handlers update only the message. `message:deleted` and `message:removed` now also
         call `hideEverywhere`, which blanks the inbox row whose `lastMessage` it is and
         the `quotedMessage` / `parentMessage` copy inside any loaded message or inbox row
         — matched on the id, because the server sends these events to members' own rooms
         too and they can name a message nothing here shows. After a removal the row's
         preview is fetched again (the server answers with the previous visible message).
         A hidden id is remembered for 60 seconds, so a `message:created` of the same
         message that arrives after its delete stays blank. `message:updated` puts the new
         words in the inbox row as well, matched on the id in the same way, so it works
         whether the server sends the event to the conversation's room only or to members'
         own rooms too.
     - `core/src/helpers/hideChatMessage.ts` (**new file**, no upstream counterpart): the
       two pure functions the above uses.
     - `core/src/store/slices/chatSlice.ts`: the `resetChat` action, exported from
       `core/src/index.ts`.
     - `core/src/hooks/chat/conversations/useConversations.tsx`: `createGroup` dispatches
       `insertConversationPreview` and no longer prepends. The creator's own
       `conversation:created` can arrive first, and the prepend then listed the group twice.
     - `core/src/hooks/chat/conversations/useFetchSpaceConversation.tsx`: returns
       `loadFailed`, `errorStatus` and `refetch()`. It caught every error and answered the
       same as before it had started. Only the newest request may write.
     - `core/src/context/conversation-context.tsx` (`ConversationProvider`), four changes:
       - **Read marks.** Upstream marks the conversation read whenever the newest loaded
         message changes, whether or not anyone is looking. New prop `autoMarkRead` (default
         `true`, upstream's behavior) and new context value `markRead(messageId?)`, which
         shares the effect's one-request-per-message guard. With `autoMarkRead={false}` the
         provider also leaves the unread badge alone on open and does not register the
         conversation as active, so unread counts keep counting until `markRead()` is called.
         `markRead` is on `ConversationContextValue` only; `UseConversationDataValues.mark` is
         upstream's.
       - **The read after a reconnect.** Upstream asks only for messages created after the
         newest held one, reads one page of 100 and never tries again. So an edit, delete or
         removal missed while the socket was down was never made up for. `catchUpMessages` is
         replaced by `useResyncChatMessages` (below); a failed read is tried again after 2, 8
         and 30 seconds.
       - **Lost access.** A 404 on that read calls `onDeleted`; a 403 calls the new `onLeft`,
         as does a live `member:left` about the signed-in user.
       - **`loadMembers`** prop (default `true`): `false` reads no member list and ignores
         `member:joined`, so `members` stays empty instead of partial.
     - `core/src/hooks/chat/messages/useResyncChatMessages.ts` (**new file**): reads the main
       stream from the newest message back to the oldest held one (pages of 100, following
       `hasMore`) and dispatches `reconcileMessages`. Past 10 pages the held window is
       replaced by what was read. Thread replies are not read again.
     - `core/src/store/slices/chatSlice.ts` also gains `reconcileMessages` (takes the
       server's copies and drops held messages the server no longer lists; keeps unsent
       entries, thread replies, messages older than the read and ones that arrived during it)
       and `discardOptimisticMessage`. `failOptimisticMessage` skips an entry the socket
       already confirmed, and `addOptimisticMessage` replaces a failed entry that has the same
       `localId` (and does nothing when that message was delivered).
     - `core/src/hooks/chat/messages/useSendMessage.tsx`: `SendMessageParams.localId`, to
       retry with the first try's id. Upstream makes a new one per call, so a retry could
       never be recognized by the server. A retry of a delivered message sends nothing and
       resolves to it; one still in flight is refused.
     - `core/src/hooks/chat/messages/useFailedMessages.ts` and
       `core/src/helpers/pendingChatSends.ts` (**new files**): `retryMessage(localId)` and
       `discardFailedMessage(localId)`. The helper keeps what each send was asked to post
       (files included, which the store cannot hold) until it succeeds or is discarded.
     - `core/src/hooks/chat/messages/useLiveChatMessages.tsx`: returns `loadFailed`,
       `errorStatus` and `refetch()` for the first page, which failed silently.
     - `core/src/hooks/chat/conversations/useConversationMembers.tsx`: `enabled` prop.
     - `core/src/hooks/chat/useConversationData.tsx`: passes the above through to the
       conversation context.

     The server's half of the double-send fix is not built yet: it has to store `localId`,
     return it to the author in the message list and answer a repeated send with the message
     it has. `reconcileMessages` and `upsertMessage` already match on a returned `localId`.

     The Agora tests are in `chat-context.agora.test.tsx`,
     `conversation-context.agora.test.tsx`, `chatSlice.agora.test.ts` and
     `useFailedMessages.agora.test.tsx`; upstream's test files are untouched.
10. **External sign-in status** — hand edits in 3 files (`authThunks.ts` and `useAuth.ts` already
    carried headers from #3, extended; `authSlice.ts` newly marked):
    - `core/src/store/slices/authSlice.ts`: new `externalAuthStatus`
      (`"idle" | "verifying" | "verified" | "failed"`) and `externalAuthError` (message, HTTP
      status, server code) state with their selectors.
    - `core/src/store/slices/authThunks.ts`: the external-user verify path records that status.
    - `core/src/hooks/auth/useAuth.ts`: returns both from `useAuth()`.

    Upstream leaves no trace when the server refuses a `signedToken` (`initialized` is true and
    there is no user), so an app cannot tell "refused" from "still checking". Additive and
    backward-compatible; also an upstream-PR candidate. The two #3 auth files are already the
    likely conflict spots, and this adds to them — re-apply by hand with the rest of #3.
11. **Default request timeout** — hand edits in 4 files, all already diverged and headed (#1, #7,
    #8; headers extended), so this adds **no new file** to the sync surface:
    - `core/src/config/runtime.ts`: `setRequestTimeout(ms)` / `getRequestTimeout()`, default
      30 seconds, `0` turns it off.
    - `core/src/config/axios.ts`: the request interceptor applies it on both instances unless the
      request set its own `timeout` or carries a `FormData` body (uploads are exempt).
    - `core/src/store/api/baseApi.ts`: `dynamicBaseQuery` passes the same value to
      `fetchBaseQuery`.
    - `core/src/index.ts`: exports the two functions.

    Upstream sets no timeout anywhere, so a server that never answers hangs a request for good,
    boot included.
12. **Unread-count badge hook** — 1 new file plus export lines in 2 files
    (`hooks/app-notifications/index.ts` newly headed; `core/src/index.ts` header extended):
    - `core/src/hooks/app-notifications/useUnreadAppNotificationsCount.ts` (**new file**, no
      upstream counterpart): returns `{ unreadCount, refresh }` — the unread notification count
      alone, for a badge that should not load the whole list as `useAppNotifications` does. It
      reads the same store, so it stays in step with `useAppNotifications`; it fetches once when a
      user is present and on `refresh`, with no timer.
    - `core/src/hooks/app-notifications/index.ts` and `core/src/index.ts`: export it and its
      `UseUnreadAppNotificationsCountValues` type.

    Additive: a new file cannot conflict, and the export lines only do if upstream edits the same
    export block. Upstream-PR candidate.
13. **Space membership from `membership/me`** — hand edits in 3 files that were stock upstream
    (newly headed), plus their tests:
    - `core/src/hooks/spaces/useSpaceData.tsx`: upstream computes every permission flag from
      `space.memberPermissions`. The Agora server's single-space answer has no such field (only
      `isMember`, true for any membership row), so every flag read "not a member", for members
      and owners too. When the field is absent the hook now asks `GET /spaces/:id/membership/me`
      and stores the answer on the space; a server that sends the field gets no second request.
      Also here: `membershipLoading`, `isRejected`, `errorStatus` (the HTTP status behind
      `error`) and `refresh()` are new values; `joinSpace` / `leaveSpace` now reject on failure
      (they swallowed it); a pending request no longer moves the member count; a failed fetch
      is asked once, not twice.
    - `core/src/hooks/spaces/useSpacePermissions.tsx`: `isRejected`.
    - `core/src/interfaces/models/Space.ts`: `"rejected"` in `SpaceMemberPermissions.status`,
      and `JoinSpaceResponse.membership.status` widened to what the server can answer.

    `useSpace()` / `SpaceProvider` pass the hook's values through, so they gain the same. The
    rejecting `joinSpace` / `leaveSpace` is the one breaking change. Server-side alternative:
    send `memberPermissions` with `GET /spaces/:id`, after which the extra request never fires.

14. **Reported-message files** — 1 new file plus export lines in 2 files
    (`hooks/reports/index.ts` newly headed; `core/src/index.ts` header extended):
    - `core/src/hooks/reports/useFetchReportFile.ts` (**new file**, no upstream counterpart):
      the Agora server lists a reported chat message's files on each item of
      `GET /reports/moderated` (id, type, size, dimensions — no address) and serves one at
      `GET /reports/:id/files/:fileId` to whoever may read the report. The hook downloads one
      as a `Blob`. Also the `ReportedFile` type and `ReportWithFiles` (`Report` plus
      `files`) — a type of our own, so upstream's `Report` in `useFetchModeratedReports.tsx`
      stays untouched.
    - `core/src/hooks/reports/index.ts` and `core/src/index.ts`: export them.

    Additive, and Agora-only: upstream's server has neither the field nor the route.

15. **The `hug` reaction** — 3 files (`interfaces/models/Reaction.ts` newly headed; the other
    two already diverged, headers extended). The Agora server accepts a ninth reaction type,
    `hug` (+2 reputation and ranking weight 2, as `love`); upstream's set is the fixed eight.
    - `core/src/interfaces/models/Reaction.ts`: `"hug"` in `ReactionType`, and `hug?: number`
      in `ReactionCounts`. The count is **optional** on purpose: an Agora server older than
      the reaction does not send the key (read `counts.hug ?? 0`), and a required key would
      break every eight-key literal, upstream's own tests included.
    - `core/src/interfaces/EntityListSortByOptions.ts`: `"hug"` in `SortByReaction`.
    - `core/src/hooks/comments/useCommentSectionData.tsx`: the optimistic comment's counts
      carry `hug`.

    `useReactionToggle` needed no change: it already reads a missing count as 0. Upstream's
    unbuilt `packages/js` and `packages/node` keep their eight-type copies (they stay
    byte-identical to upstream). Additive, and Agora-only.

16. **Restrictions and appeals** — 4 new files, 2 newly headed upstream files, and additions
    in 6 files that were already diverged. The Agora server keeps upstream's suspension
    (`403 user/suspended`, writes refused) and adds to it: a `restriction` field on that
    refusal, a stricter `locked` level where reads are refused too, two member routes
    (`GET /restrictions/me`, `POST /restrictions/:id/appeals`) and two project-wide refusals
    (`auth/signups-closed`, `security/address-blocked`). Everything here degrades to
    upstream's behaviour against a server without them.
    - `core/src/interfaces/models/Restriction.ts` (**new**): `Restriction`,
      `RestrictionAppeal`, `RestrictionKind`, `RestrictionCategory`, `AppealStatus`. An
      unknown `kind` reads as `locked`, an unknown `category` as `other`.
    - `core/src/errors/SuspendedError.ts` (newly headed): optional `kind`, `restrictionId`
      and `category`. The class is otherwise upstream's.
    - `core/src/errors/restrictionErrors.ts` (**new**): `SignupsClosedError`,
      `AddressBlockedError`, their guards, and the one function that turns a refused
      response into a typed error.
    - `core/src/helpers/restrictionState.ts` (**new**): a module-level store (not a Redux
      slice, so no upstream store file changes) holding the fetched restrictions and the
      **lock**. Once the server has answered "locked", requests are rejected before they
      are sent with the same `SuspendedError`; `/auth/` and `/restrictions/` stay open. The
      lock belongs to the token's user, ends with its `endDate`, and every 30 seconds lets
      one request through as a probe: a served probe clears it.
    - `core/src/config/axios.ts` and `core/src/store/api/baseApi.ts` (both already diverged):
      ask that gate before each request, report `user/suspended` refusals to it, and (axios,
      both instances) reject with the typed errors. All three refusals are 403s, so none
      reaches the 401 refresh. `useAxiosPrivate.ts` is not changed: its own
      `user/suspended` branch now receives an error the transport has already typed.
    - `core/src/hooks/restrictions/useRestrictions.ts` (**new**): `{ restrictions, active,
      loading, error, supported, refetch, appeal }`. A 404 on the read means "no such
      route" (`supported: false`) and the list is derived from `AuthUser.suspensions`. It
      reads again on window focus, on any `SuspendedError`, after `appeal()` and when an
      `until` passes.
    - `core/src/hooks/user/useUser.ts` (newly headed): `isLocked` and `restriction`.
    - `core/src/context/chat-context.tsx` (already diverged): no socket while the member is
      locked (made again when the lock clears), and a handshake refused as `suspended` is
      reported without the token refresh of #9.
    - `core/src/store/slices/authThunks.ts` and `core/src/hooks/auth/useAuth.ts` (already
      diverged): sign-up and sign-in reject with `SignupsClosedError` /
      `AddressBlockedError` where they used to reject with a plain `Error`.
    - `core/src/index.ts`: exports.

    Not built: a restriction notice component (the fork ships no UI packages), and typed
    codes on the platform `useOAuthSignIn` hooks (read the redirect's `?error=` with
    `parseOAuthRedirectUrl`). Tests in `*.restrictions.agora.test.ts(x)`,
    `useRestrictions.agora.test.tsx` and `chat-context.agora.test.tsx`.

### Previously diverged, now dissolved into upstream

These were tracked divergences that upstream later implemented independently; on the sync that
brought them in we took upstream's version and dropped our fork copy (and its header). Recorded here
so the history is legible — **do not re-add them**:

- **Chat timestamps as ISO strings** (was #5). Upstream's `fix/core-timestamps-as-string` retyped
  `ChatMessage.createdAt/updatedAt` and `Conversation.lastMessageAt` to `string` and switched the
  optimistic send to `new Date().toISOString()` — identical to our fork fix. Dissolved in the v7.4.x
  sync.
- **Boot latch + single-flight refresh** (was most of #8). Upstream v7.13.5 added
  `config/authGate.ts`, `hooks/auth/useAuthGate.ts` and `config/refreshAccessToken.ts`, which hold
  boot-time requests until auth is ready and coalesce refreshes — and go further than ours did
  (pre-emptive rotation of a near-expiry token, a 5-second ready timeout, a gate that can
  re-close). We took theirs and removed `armAuthLatch` / `markAuthSettled` / `whenAuthSettled` and
  the single-flight from `config/runtime.ts`, the latch-arming from `replyke-context.tsx` and
  `replyke-integration-context.tsx`, and "no `Bearer null`" from `useAxiosPrivate.ts` (upstream
  dropped it too). What #8 still carries is listed under #8. Dissolved in the v7.13.5 sync.
- **Sign-out always clears local state** (was part of #3, `authThunks.ts`). Upstream's sign-out
  now proceeds with the local teardown on any server failure except one: the server's own
  statement that a push **unbind** failed (`isUnbindFailure`), where the account is kept so the
  user can retry instead of going on receiving notifications for an account they can no longer
  reach. We took theirs verbatim. Dissolved in the v7.13.5 sync.
- **`include` past page 1 of comments** (was part of #9, `useEntityComments.tsx`). Fixed upstream
  the same way. Dissolved in the v7.13.5 sync.
- **`useReplies` hook order** (was part of #9). Upstream moved the effect above the early return
  too, and added two behaviors we folded into our version: no fetch while the comment is not in
  the tree, and a refetch when it is re-added. The rest of the `useReplies` fix is still ours.
- **Account-sync desync guard** (was part of #3, `useAccountSync.ts`). Upstream shipped the same
  corrupt-account-map guard and **improved** it (keys off the *refresh* token's `sub`, not the access
  token's, and also covers cross-tab account swaps). We took theirs verbatim. Dissolved in the v7.4.x
  sync.

## Upstream code we carry but do not build

Since v7.13.5 upstream is one large monorepo. Alongside the four packages we publish it holds
`packages/cli`, `packages/js`, `packages/node`, `packages/ui-core-react-js`,
`packages/ui-core-react-native`, plus `docs/`, `registry/`, `playground/`, `.githooks/` and
`.github/scripts/`. On `agora` these are **kept in the tree byte-identical to upstream** — so a
merge into them can never conflict — and are otherwise inert:

- `pnpm-workspace.yaml` lists only `packages/core`, `react-js`, `react-native` and `expo` (upstream
  globs `packages/**/*` and adds `registry` and `playground`). Nothing else is installed or built.
- The root `tsconfig.json` `include` names the same four `src` trees.
- `rename-to-agora.sh` renames only those four packages; the rest keep their `@sublay/*` names.
- Root `package.json` keeps agora's scripts (`build-all`, `patch`/`minor`/`major`, `publish-*`);
  upstream's `react:*` / `cli:*` / `node:*` / `js:*` / `ui-core:*` scripts are not taken.
- The four packages' `package.json` drop upstream's `prepublishOnly` publish-target gate (it
  enforces upstream's `main`/`v8` branch rules) and point `repository` at this repo.
- Upstream's workflows (`test.yml`, `cli.yml`, `js.yml`, `node.yml`, `ui-core.yml`,
  `v8-guard.yml`, `notify-outside-activity.yml`) are **deleted on `agora`**; `ci.yml` (which now
  also runs the tests) and `publish.yml` are ours. Expect a modify/delete conflict on one of those
  files whenever upstream edits it — resolve with `git rm`.

These files are config, not SDK behavior, so they are not numbered divergences; they are the
standing cost of upstream's consolidation.

## Sync workflow

```bash
# 1. Pull upstream onto main (clean — main has no edits, just mirrors upstream)
git fetch upstream
git checkout main
git merge --ff-only upstream/main          # or: git reset --hard upstream/main

# 2. Merge upstream into our working branch
git checkout agora
git merge main
#   (If an upstream delta is a *pure* rebrand/rename you're declining wholesale — as the
#    @replyke->@sublay one was — record it without taking content: `git merge -s ours main`.)
#   Conflicts are rare and predictable:
#   - Rename lines DON'T usually conflict: upstream uses @sublay (formerly @replyke), we use
#     @agora-sdk, and git takes ours unless upstream edited the exact same import line.
#   - The 4 base-URL files above are the likely conflict spots if upstream refactors them —
#     re-apply our env-driven version, keeping upstream's surrounding logic.

#   Rename-only conflicts (upstream edited a line our rename also changed) resolve mechanically:
#   re-run the 3-way merge for each conflicted file with the rename applied to the base and to
#   upstream's side first (`git show :1:f`, `:3:f` through the script's two perl substitutions,
#   then `git merge-file`). In the v7.13.5 sync that cleared 28 of 63 conflicts untouched.
#   Take pnpm-lock.yaml from `main` and let `pnpm install` prune it to our four packages — basing
#   it on agora's old lockfile resolved react and react-dom to different versions.

# 3. Re-apply scope + identifiers to any NEW upstream code (idempotent).
#    NEW upstream files arrive with @sublay/* scope and Sublay*/sublay* identifiers — the script
#    converts both passes deterministically.
./rename-to-agora.sh

# 4. Relink + verify
pnpm install
pnpm run build-all

# 5. Ship
git commit -am "Sync upstream <date/sha>"
git push origin agora && git push github agora
```

## Why this stays cheap

Git only conflicts when **both** sides change the **same lines**. Upstream never touches our
`@agora-sdk` rename (they use `@sublay`, formerly `@replyke`), so the rename almost never conflicts
— and when a new `@sublay` (or legacy `@replyke`) reference or `Sublay*` identifier arrives from
upstream, step 3 converts it deterministically. The real review surface each sync is the 4
base-URL files plus the 2 auth-flow files (divergence #3), `EntityListSortByOptions.ts`
(divergence #5), and the transport files (divergence #8: `runtime.ts`, `axios.ts`,
`useAxiosPrivate.ts`, `baseApi.ts`) — keep those edits surgical and syncing remains a few minutes
of work. Of the #8 files only `useAxiosPrivate.ts` holds much upstream code; `axios.ts` is 9 lines
upstream and effectively all ours, so upstream can rarely conflict with its internals. Divergence #9 adds the comment-thread and
mention files to that surface (`useReplies.tsx` most of all) until upstream fixes the same bugs;
#10 and #11 sit in files that were already on it, plus `authSlice.ts`; #9's notification fix adds
the three app-notification files, #12 is a new file plus export lines, and #13 adds the three
space files (`useSpaceData.tsx` most of all). #9's chat fixes are additions inside
`chat-context.tsx` (already on the surface) plus eight chat files, of which
`useFetchSpaceConversation.tsx` is restructured and `conversation-context.tsx` has the most
added to it; #14 is a new file plus export lines, and #15 adds `Reaction.ts` (a few lines). #16 adds `SuspendedError.ts` and `useUser.ts` (a few lines each) and blocks inside `axios.ts`, `baseApi.ts` and `chat-context.tsx`.

Each sync may also require adapting a handful of merged-in upstream **test fixtures** — because
agora runs `tsc` over tests (upstream uses vitest/esbuild, which skips typechecking) and because
agora's 401-refresh and runtime base-URL divergences change what those tests assert. This is
expected, not a divergence in product behavior (the v7.6.2 sync adapted 8 such fixtures).

> ⚠️ Never commit `@agora-sdk` names onto `main` — it must stay a clean mirror of upstream so step 1
> always fast-forwards.
