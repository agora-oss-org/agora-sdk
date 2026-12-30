// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie — the signed-in member's restrictions and their appeals
// (divergence #16).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback, useEffect, useMemo, useState, useSyncExternalStore } from "react";
import useAxiosPrivate from "../../config/useAxiosPrivate";
import useProject from "../projects/useProject";
import { useReplykeSelector } from "../../store/hooks";
import { selectUser as selectAuthUser } from "../../store/slices/authSlice";
import {
  getRestrictionSnapshot,
  notifyRestrictionsStale,
  setFetchedRestrictions,
  setRestrictionFetchState,
  subscribeRestrictions,
  subscribeRestrictionsStale,
} from "../../helpers/restrictionState";
import {
  isRestrictionActive,
  normalizeRestriction,
  pickActiveRestriction,
  type Restriction,
  type RestrictionAppeal,
} from "../../interfaces/models/Restriction";
import type { AuthUser } from "../../interfaces/models/User";

/** The longest delay a timer takes; a later `until` is re-armed when this one fires. */
const MAX_TIMER_MS = 2_147_000_000;

export interface UseRestrictionsValues {
  /** The member's active restrictions: none or one today. */
  restrictions: Restriction[];
  /** The one that governs (a `locked` one first), or `null`. */
  active: Restriction | null;
  loading: boolean;
  /** A failed read. A server without the routes is not an error: see `supported`. */
  error: Error | null;
  /**
   * `false` when the server has no restriction routes (upstream, or an older Agora server):
   * `restrictions` is then derived from `AuthUser.suspensions` and cannot be appealed.
   * `null` until the first answer.
   */
  supported: boolean | null;
  refetch: () => Promise<void>;
  /** Posts an appeal. Rejects on a refusal (409 `security/appeal-not-allowed`, 400, 404). */
  appeal: (restrictionId: string, statement: string) => Promise<RestrictionAppeal>;
}

/** What an upstream-shaped `suspensions` array says, as restrictions. */
function deriveFromSuspensions(
  suspensions: AuthUser["suspensions"] | null | undefined,
  now: number,
): Restriction[] {
  return (suspensions ?? [])
    .filter((s) => {
      const start = new Date(s.startDate).getTime();
      return !Number.isNaN(start) && start <= now;
    })
    .map((s) => ({
      id: null,
      kind: "suspended" as const,
      category: "other" as const,
      message: s.reason,
      startedAt: s.startDate,
      until: s.endDate,
      appeal: { canAppeal: false, nextAppealAt: null, closed: false, latest: null },
    }))
    .filter((r) => isRestrictionActive(r, now));
}

// One read at a time, however many components mount the hook.
let inflight: { key: string; promise: Promise<void> } | null = null;

function useRestrictions(): UseRestrictionsValues {
  const axios = useAxiosPrivate();
  const { projectId } = useProject();
  const authUser = useReplykeSelector(selectAuthUser);
  const userId = authUser?.id ?? null;

  const snapshot = useSyncExternalStore(
    subscribeRestrictions,
    getRestrictionSnapshot,
    getRestrictionSnapshot,
  );
  // Bumped when an `until` passes, so what is active is worked out again.
  const [tick, setTick] = useState(0);

  const refetch = useCallback(async (): Promise<void> => {
    if (!projectId || !userId) return;
    const key = `${projectId}:${userId}`;
    if (inflight?.key === key) return inflight.promise;

    const run = async () => {
      if (getRestrictionSnapshot().userId !== userId) {
        // Another account's answer. The lock is left alone: the transport checks whose it is.
        setRestrictionFetchState({ restrictions: [], supported: null, error: null });
      }
      setRestrictionFetchState({ userId, loading: true });
      try {
        const response = await axios.get(`/${projectId}/restrictions/me`);
        const list = Array.isArray(response.data?.restrictions)
          ? response.data.restrictions.map(normalizeRestriction)
          : [];
        setFetchedRestrictions(userId, list);
      } catch (err: any) {
        if (err?.response?.status === 404) {
          // No such route: upstream, or an Agora server older than restrictions.
          setRestrictionFetchState({
            userId,
            restrictions: [],
            supported: false,
            loading: false,
            error: null,
          });
        } else {
          setRestrictionFetchState({
            userId,
            loading: false,
            error: err instanceof Error ? err : new Error(String(err)),
          });
        }
      }
    };

    const promise = run().finally(() => {
      if (inflight?.promise === promise) inflight = null;
    });
    inflight = { key, promise };
    return promise;
  }, [axios, projectId, userId]);

  // Once signed in; again for another account; emptied on sign-out.
  useEffect(() => {
    if (!userId) {
      if (getRestrictionSnapshot().userId !== null) {
        setRestrictionFetchState({
          userId: null,
          restrictions: [],
          supported: null,
          loading: false,
          error: null,
        });
      }
      return;
    }
    if (getRestrictionSnapshot().userId !== userId) void refetch();
  }, [userId, refetch]);

  // A refusal the state did not expect, a cleared lock, or a refused chat handshake.
  useEffect(() => subscribeRestrictionsStale(() => void refetch()), [refetch]);

  // Window focus / tab shown. React Native has neither: call refetch() from AppState there.
  useEffect(() => {
    const onFocus = () => void refetch();
    const onVisible = () => {
      if (typeof document !== "undefined" && document.visibilityState === "visible") {
        void refetch();
      }
    };
    const win: any = typeof window !== "undefined" ? window : null;
    const doc: any = typeof document !== "undefined" ? document : null;
    if (typeof win?.addEventListener === "function") win.addEventListener("focus", onFocus);
    if (typeof doc?.addEventListener === "function") {
      doc.addEventListener("visibilitychange", onVisible);
    }
    return () => {
      if (typeof win?.removeEventListener === "function") {
        win.removeEventListener("focus", onFocus);
      }
      if (typeof doc?.removeEventListener === "function") {
        doc.removeEventListener("visibilitychange", onVisible);
      }
    };
  }, [refetch]);

  const mine = snapshot.userId === userId && userId !== null;
  const restrictions = useMemo(() => {
    if (!mine) return [];
    const now = Date.now();
    if (snapshot.supported === false) return deriveFromSuspensions(authUser?.suspensions, now);
    return snapshot.restrictions.filter((r) => isRestrictionActive(r, now));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mine, snapshot.supported, snapshot.restrictions, authUser?.suspensions, tick]);

  const active = useMemo(() => pickActiveRestriction(restrictions), [restrictions]);

  // When the soonest `until` passes: drop it from what is shown, and ask the server.
  useEffect(() => {
    const ends = restrictions
      .map((r) => (r.until ? new Date(r.until).getTime() : NaN))
      .filter((t) => !Number.isNaN(t));
    if (ends.length === 0) return;
    const delay = Math.min(Math.max(Math.min(...ends) - Date.now(), 0) + 500, MAX_TIMER_MS);
    const timer = setTimeout(() => {
      setTick((n) => n + 1);
      void refetch();
    }, delay);
    return () => clearTimeout(timer);
  }, [restrictions, refetch]);

  const appeal = useCallback(
    async (restrictionId: string, statement: string): Promise<RestrictionAppeal> => {
      if (!projectId) throw new Error("No projectId available.");
      try {
        const response = await axios.post(
          `/${projectId}/restrictions/${restrictionId}/appeals`,
          { statement },
        );
        const created = response.data as RestrictionAppeal;
        // Show it at once; the read that follows brings the server's own view.
        const held = getRestrictionSnapshot();
        setRestrictionFetchState({
          restrictions: held.restrictions.map((r) =>
            r.id === restrictionId
              ? { ...r, appeal: { ...r.appeal, canAppeal: false, latest: created } }
              : r,
          ),
        });
        return created;
      } finally {
        // After a success, and after a refusal too: a 409 means what we held was out of date.
        notifyRestrictionsStale();
      }
    },
    [axios, projectId],
  );

  return {
    restrictions,
    active,
    loading: mine ? snapshot.loading : false,
    error: mine ? snapshot.error : null,
    supported: mine ? snapshot.supported : null,
    refetch,
    appeal,
  };
}

export default useRestrictions;
