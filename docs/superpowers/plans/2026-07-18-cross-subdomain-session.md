# Cross-Subdomain Session (Upstream PR) Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Add an opt-in, web-only cross-subdomain session capability to the Sublay SDK (a parent-domain refresh-token cookie so sibling first-party subdomains share one login), and land it as a PR against `sublay-io/monorepo`; separately, document the cookie contract in the agora-sdk repo.

**Architecture:** The feature lives entirely in the **web** package `@sublay/react-js`, where the web `AccountManager` and `webAccountStorage` already are. A pure `crossSubdomainCookie.ts` helper owns the cookie format; a `useCrossSubdomainSession` hook does publish/adopt/clear against the Redux store; `AccountManager` mounts the hook and the react-js `SublayProvider` override exposes the opt-in prop. Core changes are limited to ~5 additive, backward-compatible store re-exports. `useAccountSync` and all platform-agnostic code are untouched; `react-native`/`expo` are untouched.

**Tech Stack:** TypeScript, React, Redux Toolkit (`@sublay/core` store), Vitest + jsdom + `@testing-library/react` (react-js test runner). pnpm workspace monorepo.

## Global Constraints

- **Target repo:** `sublay-io/monorepo` (upstream). Work in a **git worktree off the local `main` branch** (agora's verbatim upstream mirror) — native `@sublay/*` scope and `Sublay*` identifiers. NEVER introduce agora divergences (`@agora-sdk/*`, `Agora*`, base-URL repoint, etc.) into this branch.
- **Package under change:** `packages/react-js` (all feature code) + `packages/core/src/index.ts` (additive exports only).
- **Opt-in, off by default:** absent the `crossSubdomainSession` prop, NO cookie is ever read or written — behavior byte-identical to today. The existing `AccountManager` test suite must stay green.
- **Cookie name default:** `sublay_sso` (overridable via `cookieName`).
- **Cookie attributes (exact):** `Domain=<cookieDomain>; Path=/; Max-Age=2592000; Secure; SameSite=Lax` (2592000 = 30 days in seconds).
- **Cookie value (exact contract):** URL-encoded JSON `{ "v": 1, "projectId": "<uuid>", "refreshToken": "<token>" }` — active account's refresh token only; no access token, no user.
- **`requestNewAccessTokenThunk` reads the refresh token from state** (`state.sublay.auth.refreshToken`), not from an argument — adoption MUST `dispatch(setRefreshToken(cookieToken))` before dispatching the thunk.
- **Test command (per task):** `pnpm --filter @sublay/react-js run test` (vitest run). Typecheck: `pnpm run typecheck` at repo root.
- **Commit style:** conventional commits; end messages with `Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>`.

---

### Task 1: Create the upstream worktree and feature branch

**Files:** none changed (environment setup).

**Interfaces:**
- Produces: an isolated worktree checked out to branch `feat/cross-subdomain-session` based on `main`, with dependencies installed and a green baseline.

- [ ] **Step 1: Create the worktree off the verbatim upstream mirror**

Run (from the agora-sdk repo root):
```bash
git worktree add -b feat/cross-subdomain-session ../monorepo-xsub main
cd ../monorepo-xsub
```
Expected: a new checkout at `../monorepo-xsub` on branch `feat/cross-subdomain-session`. Confirm `git show HEAD:package.json | grep '"name"'` prints `"@sublay/monorepo"` (verbatim upstream, NOT `@agora-sdk`).

- [ ] **Step 2: Install dependencies**

Run: `pnpm install`
Expected: install completes cleanly.

- [ ] **Step 3: Establish a green baseline**

Run: `pnpm --filter @sublay/react-js run test`
Expected: existing react-js suite (`AccountManager.test.tsx`, `PushTokenAdapter.test.ts`, `hooks/useOAuthSignIn.test.ts`) all PASS. If not, stop — the branch base is broken, not our change.

- [ ] **Step 4: Confirm the thunk's state-read assumption**

Run: `git grep -n "state.sublay.auth.refreshToken" packages/core/src/store/slices/authThunks.ts`
Expected: a match inside `requestNewAccessTokenThunk` — confirms adoption must seed `setRefreshToken` before dispatching. If the symbol moved, adjust Task 4's adopt step accordingly.

---

### Task 2: Additive store re-exports from `@sublay/core`

**Files:**
- Modify: `packages/core/src/index.ts` (the `authSlice` export block near line 113 and the `accountsSlice` export block near line 122)

**Interfaces:**
- Consumes: existing symbols in `packages/core/src/store/slices/authSlice.ts` (`setRefreshToken`, `selectRefreshToken`) and `packages/core/src/store/slices/accountsSlice.ts` (`selectAccounts`, `selectActiveAccountId`, `selectAccountsReady`) — all already used internally by `useAccountSync`.
- Produces: these five symbols become importable as `@sublay/core` public exports for react-js.

- [ ] **Step 1: Write a failing import test**

Create `packages/core/src/store/crossSubdomainExports.test.ts`:
```ts
import { describe, it, expect } from "vitest";
import * as core from "../index";

describe("core exports required by react-js cross-subdomain session", () => {
  it("re-exports the store primitives the feature needs", () => {
    expect(typeof core.setRefreshToken).toBe("function");
    expect(typeof core.selectRefreshToken).toBe("function");
    expect(typeof core.selectAccounts).toBe("function");
    expect(typeof core.selectActiveAccountId).toBe("function");
    expect(typeof core.selectAccountsReady).toBe("function");
  });
});
```

- [ ] **Step 2: Run it and watch it fail**

Run: `pnpm --filter @sublay/core run test -- crossSubdomainExports`
Expected: FAIL — `core.setRefreshToken` etc. are `undefined` (not yet re-exported).

- [ ] **Step 3: Add the additive exports**

In `packages/core/src/index.ts`, extend the `authSlice` export block (currently `setTokens, setInitialized, selectAccessToken`) to add `setRefreshToken` and `selectRefreshToken`:
```ts
export {
  setTokens,
  setRefreshToken,
  setInitialized,
  selectAccessToken,
  selectRefreshToken,
} from "./store/slices/authSlice";
```
And extend the `accountsSlice` export block (currently `MAX_ACCOUNTS`, `AccountSummary`, `AccountEntry`, `AccountMap`) to add the three selectors:
```ts
export {
  MAX_ACCOUNTS,
  selectAccounts,
  selectActiveAccountId,
  selectAccountsReady,
  type AccountSummary,
  type AccountEntry,
  type AccountMap,
} from "./store/slices/accountsSlice";
```
> If any symbol name differs in the slice file, use the slice's actual export name — verify with `git grep -nE "export (const|function) (setRefreshToken|selectRefreshToken)" packages/core/src/store/slices/authSlice.ts` and the accountsSlice equivalent.

- [ ] **Step 4: Run the test — it passes**

Run: `pnpm --filter @sublay/core run test -- crossSubdomainExports`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `pnpm run typecheck`
Expected: no errors.

- [ ] **Step 6: Commit**

```bash
git add packages/core/src/index.ts packages/core/src/store/crossSubdomainExports.test.ts
git commit -m "feat(core): re-export auth/accounts store primitives for platform hooks

Additive, backward-compatible re-exports (setRefreshToken, selectRefreshToken,
selectAccounts, selectActiveAccountId, selectAccountsReady) for use by the
web-only cross-subdomain session feature in @sublay/react-js.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 3: The pure cookie helper `crossSubdomainCookie.ts`

**Files:**
- Create: `packages/react-js/src/crossSubdomainCookie.ts`
- Test: `packages/react-js/src/crossSubdomainCookie.test.ts`

**Interfaces:**
- Produces:
  - `interface CrossSubdomainConfig { cookieDomain: string; cookieName?: string }`
  - `interface CrossSubdomainPayload { v: 1; projectId: string; refreshToken: string }`
  - `const DEFAULT_COOKIE_NAME = "sublay_sso"`
  - `const COOKIE_MAX_AGE_SECONDS = 2592000`
  - `serializeCrossSubdomainPayload(payload: CrossSubdomainPayload): string`
  - `parseCrossSubdomainValue(raw: string): CrossSubdomainPayload | null`
  - `buildCookieString(name: string, value: string, opts: { domain: string; maxAgeSeconds: number }): string`
  - `writeCrossSubdomainCookie(config: CrossSubdomainConfig, payload: CrossSubdomainPayload): void`
  - `readCrossSubdomainCookie(config: CrossSubdomainConfig): CrossSubdomainPayload | null`
  - `clearCrossSubdomainCookie(config: CrossSubdomainConfig): void`

- [ ] **Step 1: Write the failing tests**

Create `packages/react-js/src/crossSubdomainCookie.test.ts`:
```ts
import { describe, it, expect, beforeEach } from "vitest";
import {
  DEFAULT_COOKIE_NAME,
  COOKIE_MAX_AGE_SECONDS,
  serializeCrossSubdomainPayload,
  parseCrossSubdomainValue,
  buildCookieString,
  writeCrossSubdomainCookie,
  readCrossSubdomainCookie,
  clearCrossSubdomainCookie,
  type CrossSubdomainPayload,
} from "./crossSubdomainCookie";

const payload: CrossSubdomainPayload = {
  v: 1,
  projectId: "proj-123",
  refreshToken: "rt-abc",
};

describe("serialize/parse round-trip", () => {
  it("round-trips a valid payload", () => {
    const raw = serializeCrossSubdomainPayload(payload);
    expect(parseCrossSubdomainValue(raw)).toEqual(payload);
  });

  it("returns null for malformed JSON", () => {
    expect(parseCrossSubdomainValue("not%20json")).toBeNull();
  });

  it("returns null when the version is wrong", () => {
    const raw = encodeURIComponent(JSON.stringify({ ...payload, v: 2 }));
    expect(parseCrossSubdomainValue(raw)).toBeNull();
  });

  it("returns null when required fields are missing or empty", () => {
    const noToken = encodeURIComponent(
      JSON.stringify({ v: 1, projectId: "p", refreshToken: "" })
    );
    expect(parseCrossSubdomainValue(noToken)).toBeNull();
  });
});

describe("buildCookieString", () => {
  it("emits the exact contract attributes", () => {
    const s = buildCookieString("sublay_sso", "VALUE", {
      domain: ".example.com",
      maxAgeSeconds: COOKIE_MAX_AGE_SECONDS,
    });
    expect(s).toBe(
      "sublay_sso=VALUE; Domain=.example.com; Path=/; Max-Age=2592000; Secure; SameSite=Lax"
    );
  });
});

describe("document.cookie I/O", () => {
  let store: string;
  beforeEach(() => {
    // Emulate a minimal cookie jar independent of jsdom's Secure/http handling.
    store = "";
    Object.defineProperty(document, "cookie", {
      configurable: true,
      get: () => store,
      set: (raw: string) => {
        const [pair] = raw.split("; ");
        const eq = pair.indexOf("=");
        const name = pair.slice(0, eq);
        const value = pair.slice(eq + 1);
        const others = store ? store.split("; ").filter((c) => !c.startsWith(name + "=")) : [];
        if (raw.includes("Max-Age=0")) {
          store = others.join("; ");
        } else {
          store = [...others, `${name}=${value}`].join("; ");
        }
      },
    });
  });

  it("uses the default cookie name and round-trips through document.cookie", () => {
    writeCrossSubdomainCookie({ cookieDomain: ".example.com" }, payload);
    expect(store).toContain(`${DEFAULT_COOKIE_NAME}=`);
    expect(readCrossSubdomainCookie({ cookieDomain: ".example.com" })).toEqual(payload);
  });

  it("honors an overridden cookie name", () => {
    const config = { cookieDomain: ".example.com", cookieName: "custom_sso" };
    writeCrossSubdomainCookie(config, payload);
    expect(store).toContain("custom_sso=");
    expect(readCrossSubdomainCookie(config)).toEqual(payload);
  });

  it("returns null when no cookie is present", () => {
    expect(readCrossSubdomainCookie({ cookieDomain: ".example.com" })).toBeNull();
  });

  it("clears the cookie", () => {
    writeCrossSubdomainCookie({ cookieDomain: ".example.com" }, payload);
    clearCrossSubdomainCookie({ cookieDomain: ".example.com" });
    expect(readCrossSubdomainCookie({ cookieDomain: ".example.com" })).toBeNull();
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @sublay/react-js run test -- crossSubdomainCookie`
Expected: FAIL — module `./crossSubdomainCookie` does not exist.

- [ ] **Step 3: Implement the helper**

Create `packages/react-js/src/crossSubdomainCookie.ts`:
```ts
export interface CrossSubdomainConfig {
  /** Parent domain the cookie is scoped to, e.g. ".example.com". Required to enable the feature. */
  cookieDomain: string;
  /** Cookie name; defaults to "sublay_sso". */
  cookieName?: string;
}

export interface CrossSubdomainPayload {
  v: 1;
  projectId: string;
  refreshToken: string;
}

export const DEFAULT_COOKIE_NAME = "sublay_sso";
export const COOKIE_MAX_AGE_SECONDS = 2592000; // 30 days

function resolveCookieName(config: CrossSubdomainConfig): string {
  return config.cookieName ?? DEFAULT_COOKIE_NAME;
}

export function serializeCrossSubdomainPayload(payload: CrossSubdomainPayload): string {
  return encodeURIComponent(JSON.stringify(payload));
}

export function parseCrossSubdomainValue(raw: string): CrossSubdomainPayload | null {
  try {
    const parsed = JSON.parse(decodeURIComponent(raw)) as unknown;
    if (
      typeof parsed === "object" &&
      parsed !== null &&
      (parsed as { v?: unknown }).v === 1 &&
      typeof (parsed as { projectId?: unknown }).projectId === "string" &&
      typeof (parsed as { refreshToken?: unknown }).refreshToken === "string" &&
      (parsed as { projectId: string }).projectId.length > 0 &&
      (parsed as { refreshToken: string }).refreshToken.length > 0
    ) {
      const p = parsed as CrossSubdomainPayload;
      return { v: 1, projectId: p.projectId, refreshToken: p.refreshToken };
    }
    return null;
  } catch {
    return null;
  }
}

export function buildCookieString(
  name: string,
  value: string,
  opts: { domain: string; maxAgeSeconds: number }
): string {
  return (
    `${name}=${value}; Domain=${opts.domain}; Path=/; ` +
    `Max-Age=${opts.maxAgeSeconds}; Secure; SameSite=Lax`
  );
}

export function writeCrossSubdomainCookie(
  config: CrossSubdomainConfig,
  payload: CrossSubdomainPayload
): void {
  document.cookie = buildCookieString(
    resolveCookieName(config),
    serializeCrossSubdomainPayload(payload),
    { domain: config.cookieDomain, maxAgeSeconds: COOKIE_MAX_AGE_SECONDS }
  );
}

export function readCrossSubdomainCookie(
  config: CrossSubdomainConfig
): CrossSubdomainPayload | null {
  const name = resolveCookieName(config);
  const cookies = document.cookie ? document.cookie.split("; ") : [];
  for (const cookie of cookies) {
    const eq = cookie.indexOf("=");
    if (eq === -1) continue;
    if (cookie.slice(0, eq) === name) {
      return parseCrossSubdomainValue(cookie.slice(eq + 1));
    }
  }
  return null;
}

export function clearCrossSubdomainCookie(config: CrossSubdomainConfig): void {
  document.cookie = buildCookieString(resolveCookieName(config), "", {
    domain: config.cookieDomain,
    maxAgeSeconds: 0,
  });
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @sublay/react-js run test -- crossSubdomainCookie`
Expected: PASS (all cases).

- [ ] **Step 5: Commit**

```bash
git add packages/react-js/src/crossSubdomainCookie.ts packages/react-js/src/crossSubdomainCookie.test.ts
git commit -m "feat(react-js): cross-subdomain cookie helper

Pure, web-only helper owning the { v, projectId, refreshToken } cookie
contract: serialize/parse, exact attribute string (Secure; SameSite=Lax;
Max-Age=30d), and document.cookie read/write/clear.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 4: The `useCrossSubdomainSession` orchestration hook

**Files:**
- Create: `packages/react-js/src/useCrossSubdomainSession.ts`
- Test: `packages/react-js/src/useCrossSubdomainSession.test.tsx`

**Interfaces:**
- Consumes (from Task 2, via `@sublay/core`): `useSublayDispatch`, `useSublaySelector`, `requestNewAccessTokenThunk`, `setRefreshToken`, `selectAccounts`, `selectActiveAccountId`, `selectAccountsReady`. From Task 3: `CrossSubdomainConfig`, `writeCrossSubdomainCookie`, `readCrossSubdomainCookie`, `clearCrossSubdomainCookie`.
- Produces: `useCrossSubdomainSession(projectId: string, config: CrossSubdomainConfig | undefined): void`.

**Behavior contract (why the code is shaped this way):**
- Two effects. **Publish/clear:** when ready, if the active account has a refresh token, write the cookie; clear ONLY on a real sign-out transition (was-authenticated → now-not) — NOT on the initial no-session boot, otherwise it would wipe the cookie before adopt can read it. **Adopt:** run once, when ready with no local session and a matching cookie; seed `setRefreshToken(cookieToken)` then dispatch the thunk; on rejection clear the cookie.
- The active refresh token is derived from the accounts map (`selectAccounts[activeAccountId].refreshToken`), NOT `authSlice.refreshToken` — so seeding `setRefreshToken` during adopt does not prematurely trigger a publish.

- [ ] **Step 1: Write the failing tests**

Create `packages/react-js/src/useCrossSubdomainSession.test.tsx`:
```ts
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render } from "@testing-library/react";

// --- controllable fake store ---
const fakeState = {
  accounts: {} as Record<string, { refreshToken: string }>,
  activeAccountId: null as string | null,
  isReady: false,
};
const dispatch = vi.fn();

vi.mock("@sublay/core", () => ({
  useSublayDispatch: () => dispatch,
  // selectors are passed to useSublaySelector; call them against the fake state
  useSublaySelector: (sel: (s: unknown) => unknown) => sel(undefined),
  selectAccounts: () => fakeState.accounts,
  selectActiveAccountId: () => fakeState.activeAccountId,
  selectAccountsReady: () => fakeState.isReady,
  setRefreshToken: (t: string) => ({ type: "auth/setRefreshToken", payload: t }),
  requestNewAccessTokenThunk: (arg: unknown) => ({ type: "auth/requestNewAccessToken", arg }),
}));

// --- spy the cookie helper ---
const write = vi.fn();
const read = vi.fn();
const clear = vi.fn();
vi.mock("./crossSubdomainCookie", () => ({
  writeCrossSubdomainCookie: (...a: unknown[]) => write(...a),
  readCrossSubdomainCookie: (...a: unknown[]) => read(...a),
  clearCrossSubdomainCookie: (...a: unknown[]) => clear(...a),
}));

import { useCrossSubdomainSession } from "./useCrossSubdomainSession";
import {
  writeCrossSubdomainCookie as _w,
  readCrossSubdomainCookie as _r,
} from "./crossSubdomainCookie";
void _w; void _r;

const CONFIG = { cookieDomain: ".example.com" };
function Harness({ config }: { config?: { cookieDomain: string } }) {
  useCrossSubdomainSession("proj-1", config);
  return null;
}

beforeEach(() => {
  fakeState.accounts = {};
  fakeState.activeAccountId = null;
  fakeState.isReady = false;
  dispatch.mockReset();
  dispatch.mockReturnValue({ unwrap: () => Promise.resolve() });
  write.mockReset();
  read.mockReset();
  clear.mockReset();
});
afterEach(() => vi.clearAllMocks());

describe("useCrossSubdomainSession — disabled", () => {
  it("does nothing when no config is provided", () => {
    fakeState.isReady = true;
    fakeState.activeAccountId = "u1";
    fakeState.accounts = { u1: { refreshToken: "rt" } };
    render(<Harness config={undefined} />);
    expect(write).not.toHaveBeenCalled();
    expect(read).not.toHaveBeenCalled();
    expect(clear).not.toHaveBeenCalled();
  });
});

describe("useCrossSubdomainSession — publish", () => {
  it("writes the cookie with the active account's refresh token when ready", () => {
    fakeState.isReady = true;
    fakeState.activeAccountId = "u1";
    fakeState.accounts = { u1: { refreshToken: "rt-active" } };
    render(<Harness config={CONFIG} />);
    expect(write).toHaveBeenCalledWith(CONFIG, {
      v: 1,
      projectId: "proj-1",
      refreshToken: "rt-active",
    });
  });
});

describe("useCrossSubdomainSession — adopt", () => {
  it("seeds the token and exchanges when ready with no session and a matching cookie", () => {
    fakeState.isReady = true;
    read.mockReturnValue({ v: 1, projectId: "proj-1", refreshToken: "cookie-rt" });
    render(<Harness config={CONFIG} />);
    expect(dispatch).toHaveBeenCalledWith({ type: "auth/setRefreshToken", payload: "cookie-rt" });
    expect(dispatch).toHaveBeenCalledWith({ type: "auth/requestNewAccessToken", arg: { projectId: "proj-1" } });
    // no local session, never was authenticated → cookie must NOT be cleared
    expect(clear).not.toHaveBeenCalled();
  });

  it("ignores a cookie scoped to a different project", () => {
    fakeState.isReady = true;
    read.mockReturnValue({ v: 1, projectId: "other-proj", refreshToken: "cookie-rt" });
    render(<Harness config={CONFIG} />);
    expect(dispatch).not.toHaveBeenCalled();
  });

  it("clears the cookie when the exchange is rejected", async () => {
    fakeState.isReady = true;
    read.mockReturnValue({ v: 1, projectId: "proj-1", refreshToken: "stale-rt" });
    dispatch.mockReturnValue({ unwrap: () => Promise.reject(new Error("auth/invalid-refresh")) });
    render(<Harness config={CONFIG} />);
    await Promise.resolve();
    await Promise.resolve();
    expect(clear).toHaveBeenCalledWith(CONFIG);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `pnpm --filter @sublay/react-js run test -- useCrossSubdomainSession`
Expected: FAIL — module `./useCrossSubdomainSession` does not exist.

- [ ] **Step 3: Implement the hook**

Create `packages/react-js/src/useCrossSubdomainSession.ts`:
```ts
import { useEffect, useRef } from "react";
import {
  useSublayDispatch,
  useSublaySelector,
  requestNewAccessTokenThunk,
  setRefreshToken,
  selectAccounts,
  selectActiveAccountId,
  selectAccountsReady,
} from "@sublay/core";
import type { CrossSubdomainConfig } from "./crossSubdomainCookie";
import {
  writeCrossSubdomainCookie,
  readCrossSubdomainCookie,
  clearCrossSubdomainCookie,
} from "./crossSubdomainCookie";

/**
 * Web-only: mirror the active account's refresh token to a parent-domain cookie so sibling
 * first-party subdomains share one login. Opt-in via `config`; a no-op when `config` is undefined.
 */
export function useCrossSubdomainSession(
  projectId: string,
  config: CrossSubdomainConfig | undefined
): void {
  const dispatch = useSublayDispatch();
  const accounts = useSublaySelector(selectAccounts);
  const activeAccountId = useSublaySelector(selectActiveAccountId);
  const isReady = useSublaySelector(selectAccountsReady);

  const wasAuthenticated = useRef(false);
  const adoptAttempted = useRef(false);

  const activeRefreshToken =
    activeAccountId && accounts[activeAccountId]
      ? accounts[activeAccountId].refreshToken
      : null;

  // Publish on token present; clear only on a real sign-out transition.
  useEffect(() => {
    if (!config || !isReady) return;
    if (activeRefreshToken) {
      wasAuthenticated.current = true;
      writeCrossSubdomainCookie(config, {
        v: 1,
        projectId,
        refreshToken: activeRefreshToken,
      });
    } else if (wasAuthenticated.current) {
      wasAuthenticated.current = false;
      clearCrossSubdomainCookie(config);
    }
  }, [config, isReady, activeRefreshToken, projectId]);

  // Adopt once, on boot, when ready with no local session but a matching cookie.
  useEffect(() => {
    if (!config || !isReady || adoptAttempted.current) return;
    if (activeRefreshToken) return; // already signed in locally
    adoptAttempted.current = true;

    const cookie = readCrossSubdomainCookie(config);
    if (!cookie || cookie.projectId !== projectId) return;

    // requestNewAccessTokenThunk reads the refresh token from state, so seed it first.
    dispatch(setRefreshToken(cookie.refreshToken));
    dispatch(requestNewAccessTokenThunk({ projectId }))
      .unwrap()
      .catch(() => clearCrossSubdomainCookie(config));
  }, [config, isReady, activeRefreshToken, projectId, dispatch]);
}
```
> If `dispatch(...).unwrap` is not present on the thunk's return in this codebase's typings, use `Promise.resolve(dispatch(requestNewAccessTokenThunk({ projectId })) as unknown as Promise<unknown>).catch(...)` — but verify against `requestNewAccessTokenThunk`'s `createAsyncThunk` return first; RTK thunks dispatched to the store return a promise with `.unwrap()`.

- [ ] **Step 4: Run the tests to verify they pass**

Run: `pnpm --filter @sublay/react-js run test -- useCrossSubdomainSession`
Expected: PASS.

- [ ] **Step 5: Typecheck**

Run: `pnpm run typecheck`
Expected: no errors (confirms Task 2's exports satisfy the imports).

- [ ] **Step 6: Commit**

```bash
git add packages/react-js/src/useCrossSubdomainSession.ts packages/react-js/src/useCrossSubdomainSession.test.tsx
git commit -m "feat(react-js): useCrossSubdomainSession publish/adopt/clear hook

Mirrors the active account's refresh token to the parent-domain cookie
(publish), adopts a matching cookie on boot by seeding setRefreshToken and
exchanging via requestNewAccessTokenThunk, and clears on sign-out or failed
adoption. Opt-in; a no-op without config.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 5: Wire the hook into `AccountManager` and expose the prop

**Files:**
- Modify: `packages/react-js/src/AccountManager.tsx`
- Modify: `packages/react-js/src/index.tsx`
- Test: `packages/react-js/src/AccountManager.test.tsx` (extend existing)

**Interfaces:**
- Consumes: `useCrossSubdomainSession` (Task 4), `CrossSubdomainConfig` (Task 3).
- Produces: `AccountManager` accepts an optional `crossSubdomainSession?: CrossSubdomainConfig` prop; the react-js `SublayProvider` override accepts and forwards it; `CrossSubdomainConfig` is re-exported from the package entry.

- [ ] **Step 1: Extend the AccountManager test (failing)**

In `packages/react-js/src/AccountManager.test.tsx`, add the cross-subdomain hook to the `@sublay/core`-adjacent mocks and a new assertion. First, mock the sibling hook module at the top of the file (after the existing `vi.mock("@sublay/core", ...)`):
```ts
const useCrossSubdomainSession = vi.fn();
vi.mock("./useCrossSubdomainSession", () => ({
  useCrossSubdomainSession: (...args: unknown[]) => useCrossSubdomainSession(...args),
}));
```
Then add a test inside `describe("AccountManager (react-js)", ...)`:
```ts
it("forwards projectId and the crossSubdomainSession config to the session hook", () => {
  const config = { cookieDomain: ".example.com" };
  render(<AccountManager crossSubdomainSession={config} />);
  expect(useCrossSubdomainSession).toHaveBeenCalledWith("test-project", config);
});

it("passes undefined config when the prop is omitted", () => {
  render(<AccountManager />);
  expect(useCrossSubdomainSession).toHaveBeenCalledWith("test-project", undefined);
});
```

- [ ] **Step 2: Run it — verify failure**

Run: `pnpm --filter @sublay/react-js run test -- AccountManager`
Expected: FAIL — `AccountManager` does not accept the prop / does not call `useCrossSubdomainSession`.

- [ ] **Step 3: Wire `AccountManager.tsx`**

Edit `packages/react-js/src/AccountManager.tsx` — add the imports and update the component (leave `webAccountStorage` unchanged):
```ts
import { useCrossSubdomainSession } from "./useCrossSubdomainSession";
import type { CrossSubdomainConfig } from "./crossSubdomainCookie";

function AccountManager({
  crossSubdomainSession,
}: {
  crossSubdomainSession?: CrossSubdomainConfig;
}) {
  const { projectId } = useProject();
  useAccountSync(webAccountStorage, projectId!);
  useCrossSubdomainSession(projectId!, crossSubdomainSession);
  return null;
}
```

- [ ] **Step 4: Expose the prop on the `SublayProvider` override**

Edit `packages/react-js/src/index.tsx` — import the type, add the prop, forward it, and re-export the type:
```ts
import type { CrossSubdomainConfig } from "./crossSubdomainCookie";

// ...existing re-exports...
export { useCrossSubdomainSession } from "./useCrossSubdomainSession";
export type { CrossSubdomainConfig } from "./crossSubdomainCookie";

export const SublayProvider: React.FC<{
  projectId: string;
  signedToken?: string | null | undefined;
  crossSubdomainSession?: CrossSubdomainConfig;
  children: React.ReactNode;
}> = ({ projectId, signedToken, crossSubdomainSession, children }) => {
  return (
    <CoreSublayProvider projectId={projectId} signedToken={signedToken}>
      <>
        <AccountManager crossSubdomainSession={crossSubdomainSession} />
        {children}
      </>
    </CoreSublayProvider>
  );
};
```

- [ ] **Step 5: Run the full react-js suite**

Run: `pnpm --filter @sublay/react-js run test`
Expected: PASS — new AccountManager tests green AND the pre-existing "wires useAccountSync…" / "renders nothing" tests still green (opt-in, no behavior change when prop absent).

- [ ] **Step 6: Typecheck + build**

Run: `pnpm run typecheck && pnpm --filter @sublay/react-js run build`
Expected: no errors; build emits ESM+CJS.

- [ ] **Step 7: Commit**

```bash
git add packages/react-js/src/AccountManager.tsx packages/react-js/src/index.tsx packages/react-js/src/AccountManager.test.tsx
git commit -m "feat(react-js): opt-in crossSubdomainSession prop on SublayProvider

AccountManager mounts useCrossSubdomainSession and the web SublayProvider
override forwards an optional crossSubdomainSession config. Absent the prop,
behavior is unchanged.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 6: Upstream docs — usage + cookie contract + security note

**Files:**
- Modify: `packages/react-js/README.md` (add a "Cross-subdomain session" section; if no README exists, create one scoped to this feature)

**Interfaces:** none (documentation).

- [ ] **Step 1: Confirm the doc target**

Run: `git ls-files packages/react-js | grep -i readme || echo "no react-js README"`
Expected: either an existing README to extend, or none (then create `packages/react-js/README.md`).

- [ ] **Step 2: Write the section**

Add to `packages/react-js/README.md`:
```markdown
## Cross-subdomain session (opt-in, web only)

Share one login across sibling first-party subdomains of a single registrable domain
(e.g. `app.example.com` and `admin.example.com`). Enable by passing a parent domain:

​```tsx
<SublayProvider
  projectId={projectId}
  crossSubdomainSession={{ cookieDomain: ".example.com" }}
>
  {children}
</SublayProvider>
​```

When enabled, the SDK publishes the active account's refresh token to a parent-domain cookie
and, on boot with no local session, adopts a matching cookie by exchanging it for a fresh
session. Absent the prop, no cookie is ever read or written.

**Cookie contract** (the format non-SDK apps can mirror):

- **Name:** `sublay_sso` (override with `cookieName`).
- **Attributes:** `Domain=<cookieDomain>; Path=/; Max-Age=2592000; Secure; SameSite=Lax`.
- **Value:** URL-encoded JSON `{ "v": 1, "projectId": "<uuid>", "refreshToken": "<token>" }`
  — the active account's refresh token only.

**Security:** the cookie is JS-readable and auto-sent to every subdomain of `cookieDomain`, so any
XSS on any such subdomain can read the refresh token. Enable this ONLY where every subdomain under
`cookieDomain` is first-party and trusted. It is off by default for this reason. A higher-security
tier (an `HttpOnly` server-set cookie with cookie auth on the API) is out of scope here.
```
> Remove the zero-width-space characters (`​`) shown around the code fences above — they are only to keep this plan's own fences from closing early; the README should use plain triple backticks.

- [ ] **Step 3: Commit**

```bash
git add packages/react-js/README.md
git commit -m "docs(react-js): document opt-in cross-subdomain session + cookie contract

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

---

### Task 7: Push the branch and open the upstream PR

**Files:** none (PR mechanics).

**Interfaces:**
- Produces: a cross-fork PR into `sublay-io/monorepo:main`.

- [ ] **Step 1: Final full-suite gate**

Run: `pnpm --filter @sublay/core run test && pnpm --filter @sublay/react-js run test && pnpm run typecheck`
Expected: all green. Do not proceed otherwise.

- [ ] **Step 2: Push the branch to the fork**

Run (from the `../monorepo-xsub` worktree):
```bash
git push -u github feat/cross-subdomain-session
```
> `github` is the remote pointing at the fork of `sublay-io/monorepo`. Confirm with `git remote -v`; if the worktree inherited a different remote name, push to the one whose URL is the fork.

- [ ] **Step 3: Open the PR against upstream**

Run:
```bash
gh pr create --repo sublay-io/monorepo --base main \
  --head "<fork-owner>:feat/cross-subdomain-session" \
  --title "feat(react-js): opt-in cross-subdomain session (parent-domain refresh-token cookie)" \
  --body "$(cat <<'EOF'
## What

Opt-in, web-only capability for `@sublay/react-js`: when configured with a parent domain, the SDK
publishes the active account's refresh token to a parent-domain cookie and adopts from it on boot,
so sibling first-party subdomains share one login. Off by default — absent the prop, behavior is
byte-identical to today.

## Design

- All feature code lives in `@sublay/react-js` (where the web `AccountManager` + `webAccountStorage`
  already are). `useAccountSync` and all platform-agnostic code are untouched; `react-native`/`expo`
  are untouched.
- `crossSubdomainCookie.ts` — pure helper owning the `{ v, projectId, refreshToken }` contract.
- `useCrossSubdomainSession` — publish on token change; adopt once on boot (seed `setRefreshToken`,
  then `requestNewAccessTokenThunk`, which reads the token from state); clear on sign-out / failed
  adoption.
- `packages/core/src/index.ts` gains 5 additive, backward-compatible store re-exports.

## Cookie contract

`sublay_sso` (overridable); `Domain=<cookieDomain>; Path=/; Max-Age=2592000; Secure; SameSite=Lax`;
value URL-encoded JSON `{ "v": 1, "projectId": "<uuid>", "refreshToken": "<token>" }`.

## Server dependency

Adoption relies on `POST /:projectId/auth/request-new-access-token` (`rotateRefreshToken`): rotation,
reuse-detection, and a short grace window so two subdomains adopting the same cookie token near-
simultaneously both succeed. This matches the existing token-rotation behavior.

## Security

The cookie is JS-readable and sent to every subdomain of `cookieDomain`; enable only across trusted
first-party subdomains. Off by default. A higher-security `HttpOnly` server-set-cookie tier is noted
as out of scope.

## Tests

Unit tests for the cookie helper (serialize/parse/build/read/write/clear) and the hook
(disabled/publish/adopt/reject-clears). Existing `AccountManager` suite stays green.

🤖 Generated with [Claude Code](https://claude.com/claude-code)
EOF
)"
```
> Fill `<fork-owner>:` with the fork's GitHub owner (the `github` remote's owner). If `gh` rejects the cross-fork head, push and open the PR from the GitHub UI using the same base/head.

- [ ] **Step 4: Report the PR URL** to the user and stop. Do not merge.

---

### Task 8: Deliverable B — cookie-contract doc in agora-sdk (separate repo/branch)

**Files (in the ORIGINAL agora-sdk checkout, on the `agora` branch — NOT the worktree):**
- Create: `docs/cross-subdomain-session-contract.md`
- Modify: `CHANGELOG.md`

**Interfaces:** none (documentation).

> This task is independent of the upstream PR's acceptance — it documents the format agora's non-SDK apps (admin) mirror by hand. Do it in the agora-sdk working directory, not the worktree.

- [ ] **Step 1: Write the contract doc**

Create `docs/cross-subdomain-session-contract.md` in the agora-sdk repo:
```markdown
# Cross-subdomain session cookie contract

The Agora/Sublay web SDK can share one login across sibling first-party subdomains via a
parent-domain refresh-token cookie (see the upstream `@sublay/react-js` `crossSubdomainSession`
prop). This document is the cookie format that **non-SDK** apps — e.g. the agora admin app, which
uses its own `session.ts`/`api.ts` — implement by hand to interoperate.

- **Name:** `sublay_sso` (SDK default; overridable per deployment via `cookieName`).
- **Attributes:** `Domain=<parent-domain>; Path=/; Max-Age=2592000; Secure; SameSite=Lax`.
- **Value:** URL-encoded JSON, carrying only the active account's refresh token:

  ​```json
  { "v": 1, "projectId": "<uuid>", "refreshToken": "<token>" }
  ​```

## Non-SDK implementation

- **Adopt (boot, no local session):** read the cookie; if `projectId` matches, exchange
  `refreshToken` via `POST /:projectId/auth/request-new-access-token` to build the local session.
- **Publish (on sign-in and every rotation):** write the cookie with the current active refresh
  token.
- **Clear (sign-out):** delete the cookie (`Max-Age=0`, same `Domain`/`Path`).

## Security

The cookie is JS-readable and auto-sent to every subdomain of the parent domain. Use ONLY across
trusted first-party subdomains. See the upstream SDK docs for the higher-security `HttpOnly` tier.
```
> Replace the zero-width-space characters around the inner code fence with plain backticks.

- [ ] **Step 2: Add a CHANGELOG entry**

In `CHANGELOG.md`, under `## [Unreleased]` → `### Added`:
```markdown
- **Docs:** cookie-contract spec for cross-subdomain session sharing
  (`docs/cross-subdomain-session-contract.md`) — the format non-SDK apps (admin) mirror. The SDK
  implementation is upstream-first (PR to `sublay-io/monorepo`), so it carries **no new fork
  divergence**; see `docs/superpowers/specs/2026-07-18-cross-subdomain-session-design.md`.
```

- [ ] **Step 3: Commit on the agora branch**

```bash
git add docs/cross-subdomain-session-contract.md CHANGELOG.md
git commit -m "docs: cross-subdomain session cookie contract

Documents the parent-domain refresh-token cookie format non-SDK apps mirror.
The SDK implementation ships upstream (sublay-io/monorepo), so this adds no
fork divergence.

Co-Authored-By: Claude Opus 4.8 (1M context) <noreply@anthropic.com>"
```

- [ ] **Step 4: Remove the worktree** (after the PR is open)

Run (from the agora-sdk repo root):
```bash
git worktree remove ../monorepo-xsub
```
Expected: worktree removed. The `feat/cross-subdomain-session` branch remains (pushed to the fork for the PR).

---

## Self-Review

**1. Spec coverage:**
- Opt-in prop, off by default → Task 5 (prop), Tasks 4/5 tests for the disabled path. ✓
- Cookie contract (name/attrs/value) → Task 3 (`buildCookieString`, serialize/parse) + Global Constraints. ✓
- Code lives in react-js, core only additive exports, no `useAccountSync`/native edits → Tasks 2–5. ✓
- Publish/adopt/clear + active-account behavior → Task 4 hook + tests. ✓
- Adopt seeds `setRefreshToken` before the thunk (state-read) → Task 4 Step 3 + Task 1 Step 4 verify. ✓
- Notification model (boot-time adopt, no live push) → adopt runs once on ready; documented in Task 6. ✓
- Server dependency (rotation/grace window) → noted in Task 7 PR body. ✓
- Security note → Task 6 (upstream docs) + Task 8 (agora doc). ✓
- Deliverable B contract doc + CHANGELOG on agora → Task 8. ✓
- Acceptance criterion 2 (byte-identical when absent) → Task 5 Step 5 (existing suite green) + disabled-path tests. ✓

**2. Placeholder scan:** No "TBD/TODO/handle edge cases"; every code step shows full code; the only bracketed values are `<fork-owner>` / `<uuid>` (genuine runtime substitutions, flagged with resolution commands).

**3. Type consistency:** `CrossSubdomainConfig`/`CrossSubdomainPayload` names, `writeCrossSubdomainCookie`/`readCrossSubdomainCookie`/`clearCrossSubdomainCookie`, `useCrossSubdomainSession(projectId, config)`, and the five core exports (`setRefreshToken`, `selectRefreshToken`, `selectAccounts`, `selectActiveAccountId`, `selectAccountsReady`) are used identically across Tasks 2–5.

**Note on acceptance criteria 1/3/4:** full end-to-end (two live subdomains, grace-window double-refresh, sign-out propagation) requires a running server + two deployed subdomains and is verified by the PR reviewer/integrator, not by unit tests. The unit tests cover the client contract and each branch (publish/adopt/reject); the plan flags the server dependency explicitly.
