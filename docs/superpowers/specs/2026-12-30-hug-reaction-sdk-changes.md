# Hand-off: a ninth reaction, `hug`

2026-12-30, from the RecoverySky app session (Jenova asked for it). Uncommitted, for the SDK
session. Nothing in the SDK was changed by the app session.

## Why

Jenova wants a hug among the reactions on a Community post: for a recovery community it is
the warmest thing to send. Agora's set is fixed at eight (upvote, downvote, like, love, wow,
sad, angry, funny) in the server's enum, the server's contract and the SDK's types, and the
server rejects anything else. So it is a server change, then this SDK change, then the app.

## The server side

Being built on agora-server branch `feat/hug-reaction` (a worktree; not merged, not released
when this was written). Its decisions:

- The type is `hug`, lowercase, **last** in the ordered list.
- Reputation: +2 to the author, as `love`.
- Ranking weight: 2, as `love`.
- A post or comment stored before the change has no `hug` key in its counts; the server
  zero-fills it on the way out.

Check the branch's CHANGELOG entry for the final word before releasing against it.

## What the SDK needs

1. `ReactionType` gains `"hug"` and `ReactionCounts` gains `hug: number`, in
   `packages/core/src/interfaces/models/Reaction.ts` and the copies in
   `packages/js/src/interfaces/Reaction.ts` and `packages/node/src/interfaces/Reaction.ts`.
   The comment above the type lists reputation per reaction: `hug` is +2.
2. Every place that enumerates the types or builds a zeroed counts object. Found by grep for
   `funny` on 2026-12-30 (read, not run):
   - `packages/core/src/hooks/comments/useCommentSectionData.tsx`
   - `packages/core/src/interfaces/EntityListSortByOptions.ts` (sort by a reaction)
   - `packages/js/src/modules/entities/fetchManyEntities.ts`
   - `packages/node/src/modules/entities/fetchManyEntities.ts`
   An optimistic toggle that starts from a literal eight-key zero object would drop or
   NaN the hug count; that is the thing to look for.
3. Reading must tolerate a server that does not send `hug` yet (an older server): a missing
   count is 0, never `undefined` arithmetic.

## What the app will do with it

Posts in the app offer thumbs-up, heart, surprised, sad and laughing (the arrows and angry
were retired from posts on 2026-12-30). The hug is added to that set, drawn as 🫂 (people hugging, Jenova's choice; not 🤗), once the
app's SDK has the type and the Community server has the branch. Until both, the app does not
offer it: the server would refuse it.
