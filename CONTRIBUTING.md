# Contributing to Agora

Thanks for your interest in contributing! 💜 Agora is an open-source, TypeScript-first SDK
for social features (comments, votes, feeds, follows, chat, and more), built as a fork of
[Replyke](https://github.com/replyke/monorepo). Contributions of all kinds are welcome — bug
reports, docs, examples, and code.

Please read the [**fork model**](#-important-this-is-a-fork-of-replyke) section before opening a
pull request; it's the one thing that's easy to get wrong here.

## Code of conduct

Be kind, be constructive, assume good faith. Harassment or discrimination of any kind isn't
welcome. We're a small project — treat maintainers and fellow contributors the way you'd want to
be treated.

## Ways to contribute

- **Report a bug** — open an issue with steps to reproduce, the package + version (`@agora-sdk/*`),
  and what you expected vs. saw.
- **Suggest a feature** — open an issue describing the use case. Because Agora tracks upstream
  Replyke (see below), new behavior is weighed against how hard it makes future merges.
- **Improve docs** — README, this file, or [SYNCING.md](SYNCING.md). Docs-only PRs are very welcome.
  (The Claude Code skill lives in its own repo, [agora-oss-org/agora-plugins](https://github.com/agora-oss-org/agora-plugins).)
- **Send code** — bug fixes and small, focused features. For anything large, open an issue first so
  we can agree on the approach before you invest time.

## ⚠️ Important: this is a fork of Replyke

Agora mirrors upstream Replyke and re-applies a deliberately small set of changes on top. Keeping
that delta small is what makes upstream merges cheap, so the branch model matters:

| Branch | What it is |
|---|---|
| **`main`** | Mirrors `upstream/main` **verbatim** — original `@replyke/*` names, **no edits**. Don't PR here. |
| **`agora`** | Our working branch (the repo default): `@agora-sdk/*` scope + the Agora changes. **PRs target `agora`.** |

**Open every pull request against the `agora` branch, never `main`.** A PR to `main` breaks the
sync model and will be redirected.

Sixteen things — and only these — diverge from upstream. [SYNCING.md](SYNCING.md) is the
authoritative list, with file paths; in short:

1. **Base-URL repoint** — the SDK reads its API base URL from the `baseUrl` prop via
   `getApiBaseUrl()`, not from env-var auto-detection. If you touch these files, keep upstream's
   surrounding logic intact.
2. **The scope and identifier rename is scripted, not hand-edited.** `./rename-to-agora.sh`
   (idempotent) converts `@replyke/*` and `@sublay/*` imports to `@agora-sdk/*` and upstream's
   `Sublay*` identifiers back to `Replyke*`. **Don't rename imports or identifiers by hand.**
3. **Auth-flow behavior** — `SignUpResult`, and the reactive refresh keyed on **any 401 and never
   a 403** (upstream refreshes on a 401/403 with no error `code`; every Agora error has one).
4. **Entity `include` passthrough** in `useEntityData`.
5. **Feed-ranking algorithms** — the `decay` / `gravity` / `wilson` / `bayesian` sort options.
6. **`emailRedirectTo`** on the native-auth email requests.
7. **`Agora*` public-API aliases** — aliases, not renames; internals keep `Replyke*`.
8. **JWT-required reads** — auth lives in the shared transport, because the Agora server requires
   a token on every content route. Never "fix" this toward upstream's public reads.
9. **Upstream bug fixes we carry** — comment threads (`useReplies` and friends), mentions, the
   notification list's failed first page, `useAxiosPrivate`'s one shared interceptor pair, and
   chat (reconnecting after a refused handshake, the inbox, `useFetchSpaceConversation`,
   `ConversationProvider`'s read marks and reconnect read, retrying a failed send), and
   deleting an entity (gone from every list; the entity context's delete rejects on failure).
   Each is an upstream-PR candidate and dissolves when upstream fixes it.
10. **External sign-in status** — `externalAuthStatus` / `externalAuthError` on `useAuth()`.
11. **Default request timeout** — 30 seconds, `setRequestTimeout(ms)` to change it.
12. **Unread-count badge hook** — `useUnreadAppNotificationsCount()`.
13. **Space membership from `membership/me`** — `useSpaceData` asks the server for the user's
    membership when a space arrives without `memberPermissions`.
14. **Reported-message files** — `useFetchReportFile()` and the `ReportWithFiles` type.
15. **The `hug` reaction** — a ninth `ReactionType` the Agora server accepts; `ReactionCounts.hug`
    is optional.
16. **Restrictions and appeals** — `useRestrictions()`, `isLocked` / `restriction` on
    `useUser()`, the `restriction` details on `SuspendedError`, `SignupsClosedError` /
    `AddressBlockedError`, and a transport that stops sending for a locked member.

Every hand-modified upstream file carries a `Modified from the original @replyke/core source.`
header (Apache-2.0 §4(b)) — **preserve it**, extend it when you add a modification, and keep edits
surgical.

**A bug fix in a stock upstream file is a new fork point.** If your change touches a file that has
no such header yet: add the header, record the file in SYNCING.md (under #9 if it fixes a bug in
upstream itself, otherwise as a new numbered divergence, and add it to the list in `CLAUDE.md`),
and tag the CHANGELOG bullet with the divergence number. Where you can, send the fix upstream too.

When in doubt, prefer the smallest change that fits an existing divergence over a new fork point.

## Development setup

This is a [pnpm](https://pnpm.io) monorepo.

```bash
git clone https://github.com/agora-oss-org/agora-sdk.git
cd agora-sdk
git checkout agora          # work off the default branch
pnpm install
pnpm run build-all          # builds all packages in dependency order
```

Build a single package while iterating:

```bash
pnpm --filter @agora-sdk/core run build
```

### Project layout

```
packages/
  core/          @agora-sdk/core         — hooks, providers, types (React + RN)
  react-js/      @agora-sdk/react-js      — web (localStorage, OAuth)
  react-native/  @agora-sdk/react-native  — bare RN (Keychain)
  expo/          @agora-sdk/expo          — Expo (SecureStore)
```

## Making a change

1. **Branch off `agora`**: `git checkout -b fix/short-description agora`.
2. Make your change, keeping it focused and consistent with the surrounding code.
3. **Update [`CHANGELOG.md`](CHANGELOG.md)** in the same PR — add a bullet under `## [Unreleased]`
   in the right group (`Added` / `Changed` / `Fixed` / `Removed`), in the **same commit** as the
   change it describes. This is required.
4. Make sure it builds: `pnpm run build-all` (CI runs install → build-all → typecheck).
5. Open a PR **against `agora`** with a clear description of what and why.

### Commit messages

We use [Conventional Commits](https://www.conventionalcommits.org/) with a leading emoji, matching
the existing history — e.g. `✨ feat(core): …`, `🐛 fix(react-js): …`, `📝 docs: …`,
`♻️ refactor: …`. Use the imperative mood and keep the subject under ~72 characters.

### Pull request checklist

- [ ] Targets the **`agora`** branch
- [ ] `pnpm run build-all` passes
- [ ] `CHANGELOG.md` `[Unreleased]` updated
- [ ] Change is surgical and doesn't widen the divergence from upstream unnecessarily
- [ ] Any edited fork-modified file keeps its `Modified from original @replyke/core` header
- [ ] Any newly modified upstream file has the header, a SYNCING.md entry, and a divergence tag on
      its CHANGELOG bullet
- [ ] Commit messages follow the convention above

## Releases

Releases are cut by maintainers, not in PRs. The flow (for reference) is `pnpm run patch` /
`minor` / `major`, which bumps every `@agora-sdk/*` package in lockstep, tags `vX.Y.Z`, and pushes;
the tag triggers the publish workflow. Just land your change on `agora` with a `[Unreleased]`
changelog entry — it'll go out in the next release.

## License & attribution

Agora is licensed under the [Apache License, Version 2.0](LICENSE). By contributing, you agree your
contributions are licensed under the same terms. Keep the [`NOTICE`](NOTICE) file and the
`Modified from original @replyke/core` headers intact — they're how this fork honors upstream
Replyke's Apache-2.0 attribution requirement.

---

Questions before you dive in? Open an issue — happy to help. 🌸
