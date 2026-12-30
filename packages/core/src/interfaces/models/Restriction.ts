// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie — the Agora server's restrictions and appeals (divergence #16).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.

/**
 * How far a restriction reaches. `suspended` is upstream's suspension: writes are refused,
 * reads work. `locked` is Agora's stricter level: everything but sign-in, token refresh,
 * sign-out and the restriction routes is refused. A value this SDK does not know is read as
 * `locked`.
 */
export type RestrictionKind = "suspended" | "locked";

/** A stable code to translate in the app. A value this SDK does not know is read as `other`. */
export type RestrictionCategory =
  | "spam"
  | "harassment"
  | "automated_activity"
  | "rules"
  | "other";

export type AppealStatus = "open" | "lifted" | "reduced" | "upheld";

export interface RestrictionAppeal {
  id: string;
  status: AppealStatus;
  statement: string;
  createdAt: string;
  decidedAt: string | null;
  /** From the admin, for the member. Plain text: never render as HTML or markdown. */
  decisionMessage: string | null;
}

export interface Restriction {
  /**
   * The restriction's id. `null` only for one derived from `AuthUser.suspensions` against a
   * server without the restriction routes (it cannot be appealed).
   */
  id: string | null;
  kind: RestrictionKind;
  category: RestrictionCategory;
  /** Plain text: never render as HTML or markdown. */
  message: string | null;
  startedAt: string;
  /** ISO time the restriction ends, or `null` for "until lifted". */
  until: string | null;
  appeal: {
    /** The only thing to gate an appeal button on: the server decides eligibility. */
    canAppeal: boolean;
    nextAppealAt: string | null;
    closed: boolean;
    latest: RestrictionAppeal | null;
  };
}

/** The `restriction` field the Agora server adds to a `user/suspended` refusal. */
export interface RestrictionRef {
  id: string | null;
  kind: RestrictionKind;
  category: RestrictionCategory;
}

const CATEGORIES: readonly string[] = [
  "spam",
  "harassment",
  "automated_activity",
  "rules",
  "other",
];

export function normalizeRestrictionKind(value: unknown): RestrictionKind {
  return value === "suspended" ? "suspended" : "locked";
}

export function normalizeRestrictionCategory(value: unknown): RestrictionCategory {
  return typeof value === "string" && CATEGORIES.includes(value)
    ? (value as RestrictionCategory)
    : "other";
}

/** Reads one restriction as the server sent it, tolerating values newer than this SDK. */
export function normalizeRestriction(raw: any): Restriction {
  const appeal = raw?.appeal ?? {};
  return {
    id: typeof raw?.id === "string" ? raw.id : null,
    kind: normalizeRestrictionKind(raw?.kind),
    category: normalizeRestrictionCategory(raw?.category),
    message: typeof raw?.message === "string" ? raw.message : null,
    startedAt: typeof raw?.startedAt === "string" ? raw.startedAt : new Date(0).toISOString(),
    until: typeof raw?.until === "string" ? raw.until : null,
    appeal: {
      canAppeal: appeal.canAppeal === true,
      nextAppealAt: typeof appeal.nextAppealAt === "string" ? appeal.nextAppealAt : null,
      closed: appeal.closed === true,
      latest: appeal.latest ?? null,
    },
  };
}

/** True while a restriction's `until` has not passed (`null` never passes). */
export function isRestrictionActive(restriction: Pick<Restriction, "until">, now = Date.now()): boolean {
  if (restriction.until == null) return true;
  const end = new Date(restriction.until).getTime();
  return Number.isNaN(end) ? true : end > now;
}

/** The restriction that governs: an active one, a `locked` one before a `suspended` one. */
export function pickActiveRestriction(
  restrictions: Restriction[],
  now = Date.now(),
): Restriction | null {
  const active = restrictions.filter((r) => isRestrictionActive(r, now));
  return active.find((r) => r.kind === "locked") ?? active[0] ?? null;
}
