// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — reads the user's membership from membership/me
// when the space carries none, reports the HTTP status of a failure, rejects on a failed join
// or leave, adds refresh, and asks a failing space once (divergence #13).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback, useEffect, useMemo, useRef, useState } from "react";

import useFetchSpace from "./useFetchSpace";
import useFetchSpaceByShortId from "./useFetchSpaceByShortId";
import useFetchSpaceBySlug from "./useFetchSpaceBySlug";
import useFetchSpaceBreadcrumb from "./useFetchSpaceBreadcrumb";
import useUpdateSpace, { UpdateSpaceProps } from "./useUpdateSpace";
import useDeleteSpace from "./useDeleteSpace";
import useJoinSpace from "./useJoinSpace";
import useLeaveSpace from "./useLeaveSpace";
import useCheckMyMembership from "./useCheckMyMembership";
import useSpacePermissions from "./useSpacePermissions";

import {
  CheckMyMembershipResponse,
  SpaceDetailed,
  SpaceIncludeParam,
  SpaceMemberPermissions,
  SpacePreview,
} from "../../interfaces/models/Space";
import { SpaceMemberStatus } from "../../interfaces/models/SpaceMember";
import { handleError } from "../../utils/handleError";

/** The HTTP status of a failed request, or null when there was no response (network, timeout). */
function statusOf(err: unknown): number | null {
  const status = (err as { response?: { status?: unknown } } | null)?.response?.status;
  return typeof status === "number" ? status : null;
}

/**
 * The membership check's answer in the shape the permission flags are computed from. No row
 * at all (`status: null`) is "not a member": null, so the flags fall back to the space's own
 * reading and posting rules, exactly as the server computed them for that case.
 */
function toMemberPermissions(m: CheckMyMembershipResponse): SpaceMemberPermissions | null {
  if (m.status === null) return null;
  return {
    isAdmin: m.permissions.isAdmin,
    isModerator: m.permissions.isModerator,
    isMember: m.isMember,
    status: m.status,
    canPost: m.permissions.canPost,
    canModerate: m.permissions.canModerate,
    canRead: m.permissions.canRead,
  };
}

export interface UseSpaceDataProps {
  space?: SpaceDetailed;
  spaceId?: string | undefined | null;
  shortId?: string | undefined | null;
  slug?: string | undefined | null;
  include?: SpaceIncludeParam;
}

export interface UseSpaceDataValues {
  space: SpaceDetailed | null | undefined;
  setSpace: React.Dispatch<React.SetStateAction<SpaceDetailed | null | undefined>>;

  // Permissions
  isMember: boolean;
  isAdmin: boolean;
  isModerator: boolean;
  canPost: boolean;
  canModerate: boolean;
  canRead: boolean;
  membershipStatus: SpaceMemberStatus | null;
  isPending: boolean;
  isBanned: boolean;
  /** A join request the space's team declined. */
  isRejected: boolean;
  /**
   * True while the space is known but this user's membership is not yet. The permission flags
   * read "not a member" during that time, so wait for false before acting on them.
   */
  membershipLoading: boolean;

  // Hierarchy
  breadcrumb: SpacePreview[];
  parentSpace: SpacePreview | null;
  childSpaces: SpacePreview[];

  // Operations
  updateSpace(
    props: Pick<UpdateSpaceProps, "update">
  ): Promise<SpaceDetailed | undefined>;
  deleteSpace: () => Promise<void>;
  /** Rejects when the request fails (after setting `error` / `errorStatus`). */
  joinSpace: () => Promise<void>;
  /** Rejects when the request fails (after setting `error` / `errorStatus`). */
  leaveSpace: () => Promise<void>;
  /** Read the space and this user's membership again, past the hook's cache. */
  refresh: () => Promise<void>;

  // State
  loading: boolean;
  error: string | null;
  /**
   * The HTTP status behind `error` (404 for a space that is gone or hidden), or null when
   * there is no error or the request got no response.
   */
  errorStatus: number | null;
}

function useSpaceData({
  spaceId,
  shortId,
  slug,
  space: spaceProp,
  include,
}: UseSpaceDataProps): UseSpaceDataValues {
  const [space, setSpace] = useState<SpaceDetailed | undefined | null>(spaceProp);
  const [loading, setLoading] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);
  const [errorStatus, setErrorStatus] = useState<number | null>(null);
  const [breadcrumb, setBreadcrumb] = useState<SpacePreview[]>([]);

  // Cache to store fetched spaces keyed by unique identifier
  const spaceCache = useRef<Record<string, SpaceDetailed>>({});
  // The identifier whose fetch last failed. A failure sets `space` to null, which re-runs the
  // fetch effect (it depends on `space`); without this the same failing request went out
  // twice, and a 404 asked twice per open is what gets a device banned behind CrowdSec.
  const failedKey = useRef<string | null>(null);

  // Fetch hooks
  const fetchSpace = useFetchSpace();
  const fetchSpaceByShortId = useFetchSpaceByShortId();
  const fetchSpaceBySlug = useFetchSpaceBySlug();
  const fetchSpaceBreadcrumb = useFetchSpaceBreadcrumb();

  // Operation hooks
  const updateSpaceHook = useUpdateSpace();
  const deleteSpaceHook = useDeleteSpace();
  const joinSpaceHook = useJoinSpace();
  const leaveSpaceHook = useLeaveSpace();
  const checkMyMembership = useCheckMyMembership();

  // Stabilize include param to prevent infinite loops when passed as inline array
  const stableInclude = useMemo(
    () => include,
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [JSON.stringify(include)]
  );

  // Compute permissions
  const permissions = useSpacePermissions({
    memberPermissions: space?.memberPermissions,
    postingPermission: space?.postingPermission || "members",
    readingPermission: space?.readingPermission || "anyone",
  });

  // Handle space update
  const handleUpdateSpace = useCallback(
    async ({ update }: Pick<UpdateSpaceProps, "update">) => {
      if (!space) return;
      try {
        const newSpace = await updateSpaceHook({
          spaceId: space.id,
          update,
        });
        if (newSpace) setSpace(newSpace);
        return newSpace;
      } catch (err) {
        handleError(err, "Failed to update space");
        setError("Failed to update space");
      }
    },
    [space, updateSpaceHook]
  );

  // Handle space delete
  const handleDeleteSpace = useCallback(async () => {
    if (!space) return;

    try {
      await deleteSpaceHook({ spaceId: space.id });
      setSpace(undefined);
    } catch (err) {
      handleError(err, "Failed to delete space");
      setError("Failed to delete space");
    }
  }, [space, deleteSpaceHook]);

  // Handle join space
  const handleJoinSpace = useCallback(async () => {
    if (!space) return;

    try {
      const response = await joinSpaceHook({ spaceId: space.id });
      const member = response.membership;
      setError(null);
      setErrorStatus(null);

      // The server answers with the membership row as it now stands: "active", "pending" for a
      // space that approves requests, or an older row untouched ("banned", "rejected").
      // CHANGED 2026-12-29: the member count rises only for a row that became active here (a
      // pending request is not a member, and the server's own count ignores it), and the
      // posting and reading flags follow the space's rules instead of assuming them.
      setSpace((prev) => {
        if (!prev) return prev;
        const active = member.status === "active";
        const wasActive = prev.memberPermissions?.status === "active";
        return {
          ...prev,
          membersCount: prev.membersCount + (active && !wasActive ? 1 : 0),
          memberPermissions: {
            isAdmin: false,
            isModerator: false,
            isMember: active,
            status: member.status,
            canPost: active
              ? prev.postingPermission !== "admins"
              : prev.postingPermission === "anyone" && member.status !== "banned",
            canModerate: false,
            canRead: prev.readingPermission === "anyone" || active,
          },
        };
      });
    } catch (err) {
      handleError(err, "Failed to join space");
      setError("Failed to join space");
      setErrorStatus(statusOf(err));
      // CHANGED 2026-12-29: rethrown. Swallowed, a caller could not tell a failed join from
      // one that worked and had nothing to show the person.
      throw err;
    }
  }, [space, joinSpaceHook]);

  // Handle leave space
  const handleLeaveSpace = useCallback(async () => {
    if (!space) return;

    try {
      await leaveSpaceHook({ spaceId: space.id });
      setError(null);
      setErrorStatus(null);

      // Remove memberPermissions. CHANGED 2026-12-29: the count drops only when an ACTIVE
      // membership ended; leaving is also how a pending request is taken back.
      setSpace((prev) => {
        if (!prev) return prev;
        const wasActive = prev.memberPermissions?.status === "active";
        return {
          ...prev,
          membersCount: wasActive ? Math.max(0, prev.membersCount - 1) : prev.membersCount,
          memberPermissions: null,
        };
      });
    } catch (err) {
      handleError(err, "Failed to leave space");
      setError("Failed to leave space");
      setErrorStatus(statusOf(err));
      throw err; // CHANGED 2026-12-29: rethrown, as joinSpace.
    }
  }, [space, leaveSpaceHook]);

  const fetchByIdentifier = useCallback(async (): Promise<SpaceDetailed | null> => {
    if (spaceId) return fetchSpace({ spaceId, include: stableInclude });
    if (shortId) return fetchSpaceByShortId({ shortId, include: stableInclude });
    if (slug) return fetchSpaceBySlug({ slug, include: stableInclude });
    return null;
  }, [fetchSpace, fetchSpaceByShortId, fetchSpaceBySlug, spaceId, shortId, slug, stableInclude]);

  // Read the space and the membership again (ADDED 2026-12-29), for a pull to refresh or after
  // something changed elsewhere (an approval, a join made on another screen). Both answers are
  // set together, so the flags never pass through "not a member" on the way.
  const refresh = useCallback(async () => {
    const id = space?.id;
    if (!id && !spaceId && !shortId && !slug) return;
    try {
      const fetched = (await fetchByIdentifier()) ?? (id ? await fetchSpace({ spaceId: id, include: stableInclude }) : null);
      if (!fetched) return;
      let memberPermissions = fetched.memberPermissions;
      if (memberPermissions === undefined) {
        memberPermissions = toMemberPermissions(await checkMyMembership({ spaceId: fetched.id }));
      }
      failedKey.current = null;
      // Keep the cache in step, or switching identifier and back would restore the old copy.
      const uniqueKey = `${spaceId ?? ""}-${shortId ?? ""}-${slug ?? ""}`;
      if (spaceId || shortId || slug) {
        spaceCache.current[uniqueKey] = { ...fetched, memberPermissions };
      }
      setError(null);
      setErrorStatus(null);
      setSpace({ ...fetched, memberPermissions });
    } catch (err) {
      handleError(err, "Failed to refresh space");
      setError("Failed to fetch space");
      setErrorStatus(statusOf(err));
    }
  }, [space?.id, spaceId, shortId, slug, fetchByIdentifier, fetchSpace, stableInclude, checkMyMembership]);

  // Fetch space effect
  useEffect(() => {
    const handleFetchSpace = async () => {
      if (!spaceId && !shortId && !slug) return;

      // If space is already loaded with matching ID, skip fetch
      if (space && spaceId && space.id === spaceId) return;
      if (space && shortId && space.shortId === shortId) return;
      if (space && slug && space.slug === slug) return;

      const uniqueKey = `${spaceId ?? ""}-${shortId ?? ""}-${slug ?? ""}`;

      // This identifier already failed: wait for `refresh()` or a different identifier.
      if (failedKey.current === uniqueKey) return;

      // If we have a cached space, update the state and exit
      if (spaceCache.current[uniqueKey]) {
        setSpace(spaceCache.current[uniqueKey]);
        return;
      }

      setLoading(true);
      setError(null);
      setErrorStatus(null);

      try {
        const fetchedSpace = await fetchByIdentifier();

        if (fetchedSpace) {
          // Store the fetched space in cache
          spaceCache.current[uniqueKey] = fetchedSpace;
          setSpace(fetchedSpace);
        } else {
          setSpace(null);
        }
      } catch (err) {
        handleError(err, "Failed to fetch space");
        failedKey.current = uniqueKey;
        setError("Failed to fetch space");
        setErrorStatus(statusOf(err));
        setSpace(null);
      } finally {
        setLoading(false);
      }
    };

    handleFetchSpace();
  }, [fetchByIdentifier, spaceId, shortId, slug, space]);

  // Membership effect (ADDED 2026-12-29, SYNCING.md #13). The permission flags are computed
  // from `space.memberPermissions`, which upstream's server sends with a single space. The
  // Agora server does not: its space carries only `isMember`, true for ANY membership row
  // (pending, banned and declined included). Against it every flag here read "not a member",
  // for members and owners too. So when a resolved space has no `memberPermissions` field at
  // all, ask `membership/me`, the server's own answer, and store it on the space. A server
  // that does send the field (null for a non-member) is left alone, with no second request.
  const spaceIdResolved = space?.id;
  const membershipMissing = !!space && space.memberPermissions === undefined;
  useEffect(() => {
    if (!spaceIdResolved || !membershipMissing) return;
    let cancelled = false;

    const apply = (memberPermissions: SpaceMemberPermissions | null) => {
      if (cancelled) return;
      setSpace((prev) =>
        prev && prev.id === spaceIdResolved && prev.memberPermissions === undefined
          ? { ...prev, memberPermissions }
          : prev
      );
    };

    checkMyMembership({ spaceId: spaceIdResolved }).then(
      (m) => apply(toMemberPermissions(m)),
      (err) => {
        // Signed out (401) is simply "not a member". Anything else is reported, and the flags
        // stay at "not a member" rather than leaving `membershipLoading` true forever.
        if (!cancelled && statusOf(err) !== 401) {
          handleError(err, "Failed to check space membership");
          setError("Failed to check space membership");
          setErrorStatus(statusOf(err));
        }
        apply(null);
      }
    );

    return () => {
      cancelled = true;
    };
  }, [spaceIdResolved, membershipMissing, checkMyMembership]);

  // Fetch breadcrumb effect
  useEffect(() => {
    const handleFetchBreadcrumb = async () => {
      if (!space?.id) {
        setBreadcrumb([]);
        return;
      }

      try {
        const breadcrumbData = await fetchSpaceBreadcrumb({
          spaceId: space.id,
        });
        setBreadcrumb(breadcrumbData.breadcrumb);
      } catch (err) {
        // Breadcrumb is not critical, just log the error
        handleError(err, "Failed to fetch space breadcrumb");
        setBreadcrumb([]);
      }
    };

    handleFetchBreadcrumb();
  }, [space?.id, fetchSpaceBreadcrumb]);

  // Update space when prop changes
  useEffect(() => {
    if (spaceProp) setSpace(spaceProp);
  }, [spaceProp]);

  return {
    space,
    setSpace,

    // Permissions
    isMember: permissions.isMember,
    isAdmin: permissions.isAdmin,
    isModerator: permissions.isModerator,
    canPost: permissions.canPost,
    canModerate: permissions.canModerate,
    canRead: permissions.canRead,
    membershipStatus: space?.memberPermissions?.status || null,
    isPending: permissions.isPending,
    isBanned: permissions.isBanned,
    isRejected: permissions.isRejected,
    membershipLoading: membershipMissing,

    // Hierarchy
    breadcrumb,
    parentSpace: space?.parentSpace || null,
    childSpaces: space?.childSpaces || [],

    // Operations
    updateSpace: handleUpdateSpace,
    deleteSpace: handleDeleteSpace,
    joinSpace: handleJoinSpace,
    leaveSpace: handleLeaveSpace,
    refresh,

    // State
    loading,
    error,
    errorStatus,
  };
}

export default useSpaceData;
