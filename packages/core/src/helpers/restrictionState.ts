// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie — what the SDK knows about the signed-in member's restrictions,
// shared by the transport, the chat socket and the hooks (divergence #16).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
//
// A module-level store, not a Redux slice, so no upstream store file has to change. Two
// things live here:
//
// 1. The restrictions `useRestrictions` fetched, for the hooks to read.
// 2. The LOCK. A locked member has every request refused, so once the server has said
//    "locked" the transport stops sending: requests are rejected here with the same
//    SuspendedError the server would have answered. Sign-in, refresh, sign-out (`/auth/`)
//    and the restriction routes stay open. The lock is learned from a refusal or from
//    `GET /restrictions/me`, so it works with no hook mounted, and it heals by itself: every
//    LOCK_RECHECK_MS one request is let through as a probe, and a probe the server answers
//    clears the lock.
import { getAccessToken } from "../config/runtime";
import { readJwtSub } from "../utils/jwt";
import { SuspendedError } from "../errors/SuspendedError";
import {
  pickActiveRestriction,
  type Restriction,
  type RestrictionCategory,
} from "../interfaces/models/Restriction";

/** How long a lock stops traffic before one request is let through to check it. */
export const LOCK_RECHECK_MS = 30_000;
/** How soon to probe again after a probe that never reached the server. */
const PROBE_RETRY_MS = 5_000;

export interface RestrictionSnapshot {
  /** The user the fetched restrictions belong to; `null` before any fetch. */
  userId: string | null;
  /** What `GET /restrictions/me` last returned for that user. */
  restrictions: Restriction[];
  /** `false` when the server has no restriction routes (a 404); `null` before the answer. */
  supported: boolean | null;
  loading: boolean;
  error: Error | null;
  /** The user the transport is locked for, or `null`. */
  lockedUserId: string | null;
}

interface Lock {
  userId: string | null;
  restrictionId: string | null;
  category: RestrictionCategory;
  reason: string | null;
  endDate: string | null;
  message: string | undefined;
  recheckAt: number;
  probing: boolean;
}

const EMPTY: RestrictionSnapshot = {
  userId: null,
  restrictions: [],
  supported: null,
  loading: false,
  error: null,
  lockedUserId: null,
};

let snapshot: RestrictionSnapshot = EMPTY;
let lock: Lock | null = null;
const listeners = new Set<() => void>();
const staleListeners = new Set<() => void>();

function publish(next: Partial<RestrictionSnapshot>): void {
  snapshot = { ...snapshot, ...next };
  listeners.forEach((listener) => listener());
}

export function getRestrictionSnapshot(): RestrictionSnapshot {
  return snapshot;
}

export function subscribeRestrictions(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Called when something suggests the fetched restrictions are out of date. */
export function subscribeRestrictionsStale(listener: () => void): () => void {
  staleListeners.add(listener);
  return () => {
    staleListeners.delete(listener);
  };
}

export function notifyRestrictionsStale(): void {
  staleListeners.forEach((listener) => listener());
}

export function setRestrictionFetchState(next: Partial<RestrictionSnapshot>): void {
  publish(next);
}

function setLock(next: Lock | null): void {
  lock = next;
  const lockedUserId = next ? next.userId : null;
  if (snapshot.lockedUserId !== lockedUserId) publish({ lockedUserId });
}

function currentUserId(): string | null {
  return readJwtSub(getAccessToken());
}

function engageLock(from: {
  restrictionId: string | null;
  category: RestrictionCategory;
  reason: string | null;
  endDate: string | null;
  message?: string;
  userId?: string | null;
}): void {
  setLock({
    userId: from.userId ?? currentUserId(),
    restrictionId: from.restrictionId,
    category: from.category,
    reason: from.reason,
    endDate: from.endDate,
    message: from.message,
    recheckAt: Date.now() + LOCK_RECHECK_MS,
    probing: false,
  });
}

/** Stores what `GET /restrictions/me` answered, and sets or clears the lock to match. */
export function setFetchedRestrictions(userId: string, restrictions: Restriction[]): void {
  publish({ userId, restrictions, supported: true, loading: false, error: null });
  const active = pickActiveRestriction(restrictions);
  if (active?.kind === "locked") {
    engageLock({
      userId,
      restrictionId: active.id,
      category: active.category,
      reason: active.message,
      endDate: active.until,
    });
  } else if (lock) {
    setLock(null);
  }
}

/**
 * Every `user/suspended` refusal comes through here: a `locked` one engages (or renews) the
 * lock, and any of them means the fetched restrictions may be stale.
 */
export function noteSuspendedError(error: SuspendedError, url?: string): void {
  if (error.kind === "locked") {
    engageLock({
      restrictionId: error.restrictionId ?? null,
      category: error.category ?? "other",
      reason: error.reason,
      endDate: error.endDate,
      message: error.message,
    });
  }
  // Not for the restriction routes themselves: the read this would start is the one that
  // was just refused.
  if (!(url ?? "").includes("/restrictions/")) notifyRestrictionsStale();
}

/** `/auth/` (sign-in, refresh, sign-out) and the restriction routes stay open to a locked member. */
function isOpenWhenLocked(url: string | undefined): boolean {
  const path = url ?? "";
  return path.includes("/auth/") || path.includes("/restrictions/");
}

function lockedError(from: Lock): SuspendedError {
  return new SuspendedError({
    message: from.message,
    reason: from.reason,
    endDate: from.endDate,
    restriction: { id: from.restrictionId, kind: "locked", category: from.category },
  });
}

export type LockGate =
  | { reject: SuspendedError; probe?: undefined }
  | { reject?: undefined; probe: boolean };

/**
 * Asked by the transport before each request. `reject` is the error to fail the request with
 * locally; `probe: true` marks the one request let through to check the lock, whose outcome
 * must be reported with `settleLockProbe`.
 */
export function gateLockedRequest(url: string | undefined): LockGate {
  if (!lock) return { probe: false };
  if (isOpenWhenLocked(url)) return { probe: false };

  // Another account (or nobody) is signed in now: the lock was not theirs.
  if (lock.userId !== currentUserId()) {
    setLock(null);
    return { probe: false };
  }
  if (lock.endDate != null && new Date(lock.endDate).getTime() <= Date.now()) {
    setLock(null);
    notifyRestrictionsStale();
    return { probe: false };
  }
  if (Date.now() >= lock.recheckAt && !lock.probing) {
    lock.probing = true;
    return { probe: true };
  }
  return { reject: lockedError(lock) };
}

/**
 * The outcome of a probe: `answered` (the server served or refused it for another reason —
 * the lock is over), `locked` (refused as locked again; noteSuspendedError has renewed the
 * lock), or `unknown` (it never reached the server, or the server could not check).
 */
export function settleLockProbe(outcome: "answered" | "locked" | "unknown"): void {
  if (!lock) return;
  if (outcome === "answered") {
    setLock(null);
    notifyRestrictionsStale();
    return;
  }
  lock.probing = false;
  if (outcome === "unknown") lock.recheckAt = Date.now() + PROBE_RETRY_MS;
}

/** Empties everything. For sign-out, an account switch, and tests. */
export function resetRestrictionState(): void {
  lock = null;
  snapshot = EMPTY;
  listeners.forEach((listener) => listener());
}
