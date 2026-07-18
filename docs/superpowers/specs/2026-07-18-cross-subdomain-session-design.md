# Cross-subdomain session sharing (parent-domain refresh-token cookie)

**Date:** 2026-07-18
**Status:** Approved — upstream-first
**Origin:** Raised from the agora-demo harness: signing in on `demo.agora-oss.org` should carry to
`admin.agora-oss.org` (and vice-versa) without a second login.

> **Supersedes the original draft of this file.** The first draft concluded "implement this inside
> the agora SDK." That was rejected: agora is a thin, documented fork of
> [sublay-io/monorepo](https://github.com/sublay-io/monorepo) (formerly `replyke/monorepo`) whose
> prime directive is minimal divergence — CLAUDE.md/SYNCING.md bold "don't add new fork points
> (eight total)." The natural seam for this feature is `useAccountSync.ts`, which is **live
> upstream-maintained code that syncs** (SYNCING.md #3 notes its sub-match guard "dissolved in the
> v7.4.x sync"). Editing it in the fork would be the single most expensive kind of divergence — a
> permanent merge-conflict surface re-applied by hand every sync. Since nothing about this feature is
> agora-specific, it belongs **upstream**, where agora inherits it divergence-free on the next sync.

## Problem

Two first-party apps on sibling subdomains of one registrable domain each hold their own session and
force a separate login. The SDK persists its session in `localStorage` (`sublay-accounts:<projectId>`
upstream; `replyke-accounts:<projectId>` in agora), which is **partitioned by origin**, so the two
subdomains cannot see each other's session. There is no browser flag that relaxes this; only a
**cookie scoped to the parent domain** (`Domain=.example.com`) is shared across subdomains.

We want an **opt-in SDK capability**: when configured with a parent domain, the SDK publishes the
active account's refresh token to a parent-domain cookie and adopts from that cookie on boot when it
has no local session. This makes "log in once, both subdomains work" true for any SDK consumer, and
defines a documented cookie contract that non-SDK apps (e.g. the agora admin app, which rolls its own
`session.ts`) implement on their side.

## Decision: two independent deliverables

### A. Upstream feature — the implementation

Implement the capability in **`sublay-io/monorepo`** and submit it as a cross-fork PR. Built in a
**git worktree off the local `main` branch** (agora's verbatim upstream mirror), so the work uses
native upstream `@sublay/*` / `Sublay*` naming and never touches the `agora` working tree. Pushed to
the existing fork; PR base `sublay-io/monorepo:main`.

The upstream code seams the feature needs already exist and were verified on `main`:

- `packages/core/src/hooks/auth/useAccountSync.ts` — the AccountManager layer (storage key
  `sublay-accounts:${projectId}`, provider `SublayProvider`), structurally identical to agora's.
- `requestNewAccessTokenThunk` in `packages/core/src/store/slices/authThunks.ts` — the
  `request-new-access-token` client path adoption exchanges through; already stores the rotated
  refresh token, the access token, and the user, so an adopted session is fully populated.

### B. Cookie-contract doc — stays in agora-sdk

A concise document in this repo describing the cookie format the SDK owns, so non-SDK consumers (the
admin app) mirror it by hand: same name, domain, shape, and `v`. This is pure documentation — **zero
code divergence** — and is the deliverable that lets other stacks code against a spec instead of
guessing. It stands independent of whether/when the upstream PR merges.

## A. Upstream feature design

### Config (opt-in, off by default)

Add a prop to the **web** `SublayProvider` override (`packages/react-js/src/index.tsx`):

```ts
crossSubdomainSession?: {
  cookieDomain: string;   // e.g. ".example.com" — REQUIRED to enable the feature
  cookieName?: string;    // default "sublay_sso"
};
```

Absent → behavior is exactly as today (no cookie touched). The feature only activates when a
`cookieDomain` is supplied, because a wrong domain silently breaks sharing and a too-broad domain is a
security problem — it must be an explicit deployment decision.

### Cookie contract (the documented format other stacks mirror)

- **Name:** `sublay_sso` (overridable via `cookieName`).
- **Attributes:** `Domain=<cookieDomain>; Path=/; Max-Age=<refresh TTL, ~30d>; Secure; SameSite=Lax`.
  `Lax` is correct: the subdomains share a registrable site, so the cookie rides top-level
  navigations between them; `Secure` = HTTPS only.
- **Value:** URL-encoded JSON, carrying **only the active account's refresh token** (+ project scope):

  ```json
  { "v": 1, "projectId": "<uuid>", "refreshToken": "<token>" }
  ```

  No access token (short-lived, minted per-app), no user object (re-fetched on exchange). `v` lets the
  format evolve.

### Where the code lives (revised — web package, not core)

Exploring upstream's real structure showed `useAccountSync` is mounted by the **web-only**
`packages/react-js/src/AccountManager.tsx` (`useAccountSync(webAccountStorage, projectId!)`), and
react-js already ships its own `SublayProvider` override that injects `<AccountManager />`. Core's
`SublayProvider` never calls `useAccountSync`. So the whole feature lives in **react-js**, which is
where the web session machinery already is:

- A new **isolated, unit-testable** helper `packages/react-js/src/crossSubdomainCookie.ts` —
  read / write / clear, owns the JSON `{ v, projectId, refreshToken }` contract and the attribute
  string. No `typeof document` guard needed: react-js is web-only, so `document` is always present.
- Publish / adopt / clear orchestration in `AccountManager.tsx`, reading the store via primitives
  core already exposes "for platform-specific hooks in react-js / react-native" (`useSublayDispatch`,
  `useSublaySelector`, `requestNewAccessTokenThunk`, `setTokens`).
- The prop is on the react-js `SublayProvider` override, passed to `<AccountManager
  crossSubdomainSession={...} />`.
- **Core change is limited to ~5 additive, backward-compatible store exports** it does not currently
  re-export (`setRefreshToken`, `selectRefreshToken` from `authSlice`; `selectAccounts`,
  `selectActiveAccountId`, `selectAccountsReady` from `accountsSlice`) — same section, same purpose as
  the existing platform-hook exports. **No edit to `useAccountSync` or any platform-agnostic logic;
  no `react-native` / `expo` changes.**

### Behavior (in the web `AccountManager`, alongside `useAccountSync`)

1. **Publish.** Whenever the active account's refresh token changes — initial sign-in and every
   rotation — write the cookie with the current active account's refresh token. This rides the
   existing Phase-C persist path, so rotation write-back is automatic.
2. **Adopt.** On boot, once `useAccountSync` has loaded from storage (`accountsReady`), if there is
   **no active account** but a cookie exists whose `projectId` matches: seed the cookie's refresh
   token into auth state (`setTokens` / `setRefreshToken`) — because `requestNewAccessTokenThunk`
   reads the refresh token **from state** (`state.sublay.auth.refreshToken`), not from an argument —
   then dispatch `requestNewAccessTokenThunk({ projectId })`. On success the normal thunk path stores
   rotated refresh + access + user and `useAccountSync`'s own Phase B upserts/activates the account
   (which re-publishes the cookie). On failure (revoked / reused / expired), **clear the cookie** and
   fall through to the unauthenticated state. Adoption goes *through* the store/thunk path, not around
   it, so it does not race `useAccountSync`'s desync guard.
3. **Clear.** On sign-out clear the cookie alongside clearing local accounts. (Sign-out already
   revokes the refresh token server-side.)
4. **Active-account switch (multi-account).** The cookie tracks **only the active account**; switching
   accounts republishes the cookie with the new active account's refresh token. Cross-subdomain
   *multi-account* mirroring is out of scope.

### Notification model

Cross-tab sync uses the `storage` event, which is **same-origin only** — it does not fire across
subdomains. So the cookie is a *pull* signal: a subdomain adopts on **boot** (and optionally on window
`focus`/`visibilitychange`, if cheap), not via live push. "Log in on A, then load/return to B → B is
signed in" — not "B updates live while already open." Live cross-subdomain push is out of scope.

### Server dependency (must hold for the PR to function)

Adoption relies on the server's `request-new-access-token` → `rotateRefreshToken` behavior: rotation
on every exchange, reuse-detection that revokes the token family, and a **grace window** (a rotated
token still accepted once within a few seconds) that lets two subdomains adopt-and-refresh the same
cookie token near-simultaneously without a false theft-response. This exists in the agora server (a
fork of the same lineage); the PR must note it as the server contract the client feature assumes, and
verify it holds against the sublay server before claiming the acceptance criteria pass end-to-end.

## Security

- The cookie is **JS-readable** (the client attaches `Authorization: Bearer`, so the token must be
  reachable from JS) and **auto-sent to every subdomain** of `cookieDomain`. Any XSS on **any**
  subdomain can read the refresh token. This is strictly a *trusted-subdomains-only* feature; off by
  default, enabled only where every subdomain under `cookieDomain` is first-party and trusted.
- Carrying **only the refresh token** (not the access token) and scoping it to a single `projectId`
  keeps the shared surface minimal, and it is no more exposed than the refresh token already is in
  `localStorage` today — just shared across trusted subdomains.
- **Higher-security alternative (documented, not this spec):** an `HttpOnly; Secure` parent-domain
  cookie set by the auth server, with the API accepting cookie auth. JS never touches the token
  (XSS-safe). This needs server + SDK auth-transport changes and is the right call if subdomains are
  ever less-than-fully-trusted. This spec is the client-cookie tier; note the tradeoff in the SDK docs
  so integrators choose deliberately.

## B. Cookie-contract doc (agora-sdk)

A short doc in this repo (e.g. `docs/cross-subdomain-session-contract.md`) stating the cookie name,
domain/attribute rules, and the `{ v, projectId, refreshToken }` value shape, plus the
trusted-subdomains-only security caveat. It documents the format so the admin app's `session.ts` /
`api.ts` — which do not use the SDK's auth — can implement the same contract by hand: read the cookie
on boot with no local session and exchange its refresh token via `request-new-access-token`; on its
own `setSession` / `patchTokens` / logout, write/clear the cookie. Same name, domain, shape, and `v`.

## Cross-repo mechanics

1. `git worktree add <sibling-dir> main` → new branch `feat/cross-subdomain-session` based on the
   verbatim upstream mirror.
2. Implement + test in native `@sublay/*` / `Sublay*` naming. No agora divergences enter the branch.
3. Push the branch to the fork; open a cross-fork PR into `sublay-io/monorepo:main` (opt-in, off by
   default, no breaking change, with tests and docs, to maximize acceptance).
4. Separately, on the `agora` branch, add deliverable B (the contract doc) and its CHANGELOG entry.
5. The worktree is removed after the PR is pushed.

## Out of scope (YAGNI)

- HttpOnly / server-set-cookie transport (the higher-security tier) — separate effort.
- Sharing the **full multi-account** map across subdomains — cookie carries only the active account.
- Live cross-subdomain push (adopt is boot/focus-time).
- Non-subdomain (fully cross-*domain*) SSO — needs an iframe/postMessage broker; not this.
- Any change to the agora fork's diverged core (`useAccountSync` etc.) — the feature ships upstream.

## Acceptance criteria

1. With `crossSubdomainSession={{ cookieDomain: ".example.com" }}`, signing in on one subdomain and
   then loading a second first-party subdomain (also SDK-configured, or implementing the contract)
   results in an authenticated session on the second with no second login.
2. Absent the prop, no cookie is ever written/read — behavior is byte-identical to today, verified by
   the existing `useAccountSync` test suite staying green.
3. Refresh-token rotation keeps the cookie current; two subdomains refreshing within the grace window
   both succeed; a stale/revoked cookie token fails adoption cleanly (cookie cleared, user sent to
   login) and does not wedge the SDK.
4. Sign-out on either subdomain clears the cookie and revokes server-side; the other subdomain is
   unauthenticated on its next load.
5. The cookie value matches the documented `{ v, projectId, refreshToken }` contract with
   `Secure; SameSite=Lax; Domain=<configured>`.
6. The `packages/react-js/src/crossSubdomainCookie.ts` helper has unit tests covering write/read/clear
   and malformed-value tolerance; core adds only additive store exports (no `useAccountSync` edit),
   and `react-native` / `expo` are untouched.
7. Deliverable B (the agora contract doc) is committed on `agora` with a CHANGELOG entry.
