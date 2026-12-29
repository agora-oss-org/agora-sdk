# Bug report

## 1. `useReplies` never sends `entityId` — every reply fetch 400s

**Status:** Fixed on `agora` (unreleased — see CHANGELOG `[Unreleased]` and SYNCING.md #9). The fix
went further than the one line proposed below: it also fixes the hook-order crash and adds
`hasMore` / `loadMore()`. Reproduced live against `@agora-sdk/core@2.0.0` + agora-server (v7).
**Impact:** `useReplies` is non-functional against the server for **all** consumers. No caller-side
workaround exists.
**Fix size:** One line, no signature change, no breaking change.

### Symptom

Any consumer that mounts `useReplies` and advances `page` past 0 gets a `400` on the reply fetch and
an empty reply list. Observed in the browser (agora-demo, nested comment thread, clicking
"View 1 reply"):

```
GET /v7/:projectId/comments?sortBy=top&page=1&limit=5&sortDir=desc&parentId=930da809-…&include=user
→ 400  comments/missing-entity-id   "entityId is required"
```

The SDK swallows it into a console line and returns nothing, so the UI shows a permanently empty
subthread rather than an error:

```
Failed to fetch replies:  - entityId is required
```

### Root cause

`useReplies` omits `entityId` from its `fetchManyComments` call
(`packages/core/src/hooks/comments/useReplies.tsx:64-71`):

```ts
const response = await fetchManyComments({
  parentId: commentId,
  page,
  sortBy,
  sortDir,
  limit: 5,
  include: "user", // Always include user for replies display
});                 // ← no entityId
```

`useFetchManyComments` builds its query params conditionally
(`useFetchManyComments.tsx:68`), so a missing `entityId` is dropped **silently** rather than
erroring at the call site:

```ts
if (entityId) params.entityId = entityId;
```

The server requires it unconditionally — `parentId` does not substitute for it
(agora-server `apps/api/src/routes/comments.ts:41`):

```ts
if (!entityId) throw Errors.badRequest("comments/missing-entity-id", "entityId is required", "entityId");
```

So the request goes out well-formed but incomplete, and is rejected.

### Why no caller can work around it

`UseRepliesProps` is `{ commentId, sortBy, sortDir }` — there is no `entityId` prop to pass, and the
hook reads none from context. Nothing a consumer does from outside can add the missing param. The
hook is unusable as shipped.

### The fix

`useReplies` already calls `useCommentSection()` for `addCommentsToTree` / `entityCommentsTree`
(`useReplies.tsx:26`), and that same context already exposes `entity`
(`useCommentSectionData.tsx:67` in `UseCommentSectionDataValues`, returned at `:505`). So the id is
available from context the hook is *already consuming*:

```ts
-  const { addCommentsToTree, entityCommentsTree } = useCommentSection();
+  const { addCommentsToTree, entityCommentsTree, entity } = useCommentSection();
…
   const response = await fetchManyComments({
+    entityId: entity?.id,
     parentId: commentId,
     …
```

No public API change: callers pass nothing new, and `useReplies` already requires a
`CommentSectionProvider` ancestor to function at all (it dereferences `entityCommentsTree!`), so
`entity` is guaranteed present wherever the hook legally runs.

### How this went unnoticed

`agora-www` does not use `useReplies`. Its `CommentNode.tsx:50` calls `useFetchManyComments()`
directly and hand-rolls the paging, tree lookup, and expand/collapse — passing `entityId` itself.
That app therefore renders nested replies correctly while the hook stays broken. The bug surfaced
only when agora-demo (the 1:1 SDK compatibility harness) tried to exercise `useReplies` as the
intended public surface for the same feature.

Worth noting as a process signal: the workaround landed in app code, so the SDK defect was never
recorded. Any new consumer reaching for the documented hook hits the same wall.

---

## 2. `useReplies` early-return precedes its `useEffect` — hook-order violation

**Status:** Open. Latent; same file, worth fixing in the same pass.

`useReplies.tsx:31-40` returns early when the comment isn't in the tree yet:

```ts
const commentData = entityCommentsTree![commentId];
if (!commentData) {
  return { replies: [], newReplies: [], loading: loadingState, page, setPage };
}
```

Both `useState` calls precede this, but the `useEffect` at `:52` follows it. So a comment that is
absent on one render and present on the next changes the hook count 2 → 3, and React throws:

```
Rendered more hooks than during the previous render.
```

Consumers avoid it by chance — mounting the hook only for comments already in the tree — but any
consumer that renders `useReplies` for a comment streaming in later (socket update, optimistic
insert, late page fold-in) will crash. The `entityCommentsTree!` non-null assertion on `:31` is the
same latent issue: it's `Partial<CommentSectionContextValues>`, so a hook mounted outside a
`CommentSectionProvider` gets a `TypeError` on property access rather than a useful error.

**Fix:** move the effect above the early return and guard inside it, and replace the `!` assertion
with a real check that fails loudly when the provider is missing.

---

## 3. `useReplies` fetches nothing until `page > 0` — undocumented

**Status:** Open. Behavioral papercut; same file.

The fetch is gated on `page > 0` (`useReplies.tsx:84-86`), and `page` initialises to `0`
(`:28`). So the documented usage — mount the hook, render `replies` — yields a permanently empty
array, no request, no loading state, no error. The consumer must know to call `setPage(1)` to
trigger the first load.

This reads as "the hook is broken" on first use and is indistinguishable from bug #1 from the
outside. Either treat page 0 as the first page, or document that `setPage(1)` is required to
initiate loading and expose something like `loadFirstPage()` so the contract is discoverable.

---

## Reproduction

Against a running agora-server with the demo seed data:

```bash
# 1. A top-level comment with repliesCount > 0
curl -s "$BASE/$PROJECT/comments?entityId=$ENTITY&limit=20" -H "authorization: Bearer $TOKEN"

# 2. What useReplies sends — 400
curl -s "$BASE/$PROJECT/comments?parentId=$COMMENT&page=1&limit=5&include=user" \
  -H "authorization: Bearer $TOKEN"
# → {"error":"entityId is required","code":"comments/missing-entity-id"}

# 3. The same request with entityId — 200, returns the reply
curl -s "$BASE/$PROJECT/comments?entityId=$ENTITY&parentId=$COMMENT&page=1&limit=5&include=user" \
  -H "authorization: Bearer $TOKEN"
```

The server-side data is fine throughout — `GET /comments/thread` returns the nested reply correctly,
and `repliesCount` is accurate on the parent. This is purely the hook's outbound request.
