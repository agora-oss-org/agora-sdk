# Syncing with upstream Replyke

This is a fork of [replyke/monorepo](https://github.com/replyke/monorepo), repointed at an
[Agora](../agora) server and rebranded to the `@agora-sdk/*` scope. This doc keeps pulling
upstream's improvements painless.

## Remotes & branches

| | |
|---|---|
| `upstream` | `github.com/jenova-marie/agora-sdk` — tracks upstream (mirrors sublay) main; read-only for us |
| `origin` | private mirror (`git.rso`) |
| `github` | public mirror (`github.com/jenova-marie/agora-sdk`) |
| **`main`** | mirrors `upstream/main` verbatim — **keep upstream's names (now `@sublay/*`, formerly `@replyke/*`), no edits** |
| **`agora`** | our working branch — `@agora-sdk/*` scope + the base-URL repoint. Pushed to `origin` + `github`. |

## What diverges from upstream (twelve things)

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
3. **Auth-flow behavior** — hand edits in 3 files, each marked with a `Modified from original
   @replyke/core` header (Apache-2.0 §4(b)):
   - `core/src/store/slices/authThunks.ts` + `core/src/hooks/auth/useAuth.ts`:
     `signUpWithEmailAndPassword` resolves to a **`SignUpResult`** (`{ status: "signed_in" }` |
     `{ status: "confirmation_required", email }`) instead of `void`, so the UI can show a
     "check your email" state when the Agora server requires email confirmation. The new
     `SignUpResult` type is re-exported from `core/src/hooks/auth/index.ts` and `core/src/index.ts`.
   - `core/src/store/slices/authThunks.ts`: sign-out now **always clears local auth state** even
     if the server-side revoke fails (a stale/expired refresh token must not strand the user
     signed in).
   - `core/src/config/useAxiosPrivate.ts`: the reactive refresh interceptor triggers on **HTTP
     401**, not upstream's 403. The Agora server returns **401** for an expired/invalid access
     token (the spec-compliant code per RFC 9110 / RFC 6750) and reserves **403** for genuine
     authorization denials (members-only spaces, ownership/operator gates). Keying refresh off 403
     meant expiry never triggered a refresh (the request just failed until a full reload re-ran the
     boot-path refresh), *and* every legitimate 403 uselessly hit the refresh endpoint. **Don't
     "fix" this back to 403 when merging upstream** — 401 is correct for the Agora server contract.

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

8. **JWT-required reads (transport-layer auth)** — hand edits in 7 files (the five transport/auth
   files already carried §4(b) headers, extended; the two provider files are newly marked —
   `replyke-context.tsx`'s new header also retroactively covers divergence #1, which it had been
   carrying unmarked). The Agora server requires a valid JWT on **all content routes** (hard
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
   untokened hook on every sync — a bug that only surfaces in production. Six shared transport
   files (five already diverged) cover
   every hook at once.
   - `core/src/config/runtime.ts`: auth transport registry — access-token getter, token
     refresher, process-wide single-flight refresh mutex, and a boot latch
     (`armAuthLatch`/`markAuthSettled`/`whenAuthSettled`, default open). The getter/refresher are a
     module-singleton rebound on every `initializeAuthThunk`, so two providers with different
     `projectId`s on one page implicitly share one refresher — last to initialize wins for both.
   - `core/src/config/axios.ts`: module-level `withAuthTransport` on **both** instances —
     attaches the store token, parks non-`/auth/` requests on the boot latch, retries once
     through the shared refresh on 401. `/auth/` URLs are exempt from the **latch** (the boot
     refresh flows through the public instance before the latch resolves — gating it deadlocks
     the SDK) and from the **401-refresh** (a failed sign-in's 401 must never trigger a refresh),
     but they still **carry the token**: the server puts `requireAuth` on `/auth/change-password`,
     `/auth/request-account-deletion`, and `/auth/confirm-account-deletion`, which the SDK calls
     through the tokenless public instance (they 401'd before this change). Known limitation:
     because the 401-refresh guard stays a blanket `/auth/` match, those authed auth routes get
     the token but not refresh-and-retry — an expired token at call time surfaces the 401.
   - `core/src/store/slices/authThunks.ts`: `initializeAuthThunk` registers the getter/refresher
     (covers standard AND integration mode) and releases the latch in `finally`.
   - `core/src/context/replyke-context.tsx` + `core/src/context/replyke-integration-context.tsx`:
     arm the latch during render (parents render before children ⇒ beats any child fetch effect).
   - `core/src/config/useAxiosPrivate.ts`: no more `"Bearer null"` when signed out; its reactive
     refresh routes through the shared single-flight (the per-request `sent` flag is shared with
     the module-level handler so a 401 is retried at most once).
   - `core/src/store/api/baseApi.ts`: `dynamicBaseQuery` parks on the latch and retries once on
     401 (RTK Query previously had no reactive refresh).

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

9. **Upstream bug fixes we carry** — hand edits in 12 upstream files plus 1 new file, each marked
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
     - `core/src/hooks/comments/useEntityComments.tsx`: `loadMore` sends `include` like page 1
       does (comments past the first page had no author); exposes `updateCommentInTree`.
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
   - **Notifications** (3 files):
     - `core/src/hooks/app-notifications/useAppNotificationsActions.ts`,
       `core/src/store/slices/appNotificationsSlice.ts` and
       `core/src/hooks/app-notifications/useAppNotifications.ts`: a failed first page used to
       leave `loading` true for good and raise an unhandled promise rejection. The slice gains
       `loadFailed` state, a `firstPageFailed` action and a selector; the actions hook dispatches
       it on failure; `useAppNotifications` returns `loadFailed` and catches the rejection in its
       initial-load effect.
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

### Previously diverged, now dissolved into upstream

These were tracked divergences that upstream later implemented independently; on the sync that
brought them in we took upstream's version and dropped our fork copy (and its header). Recorded here
so the history is legible — **do not re-add them**:

- **Chat timestamps as ISO strings** (was #5). Upstream's `fix/core-timestamps-as-string` retyped
  `ChatMessage.createdAt/updatedAt` and `Conversation.lastMessageAt` to `string` and switched the
  optimistic send to `new Date().toISOString()` — identical to our fork fix. Dissolved in the v7.4.x
  sync.
- **Account-sync desync guard** (was part of #3, `useAccountSync.ts`). Upstream shipped the same
  corrupt-account-map guard and **improved** it (keys off the *refresh* token's `sub`, not the access
  token's, and also covers cross-tab account swaps). We took theirs verbatim. Dissolved in the v7.4.x
  sync.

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
the three app-notification files, and #12 is a new file plus export lines.

Each sync may also require adapting a handful of merged-in upstream **test fixtures** — because
agora runs `tsc` over tests (upstream uses vitest/esbuild, which skips typechecking) and because
agora's 401-refresh and runtime base-URL divergences change what those tests assert. This is
expected, not a divergence in product behavior (the v7.6.2 sync adapted 8 such fixtures).

> ⚠️ Never commit `@agora-sdk` names onto `main` — it must stay a clean mirror of upstream so step 1
> always fast-forwards.
