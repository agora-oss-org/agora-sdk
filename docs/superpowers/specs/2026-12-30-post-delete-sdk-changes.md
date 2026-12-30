# Hand-off: a deleted post leaves every list, and a failed delete is reported

2026-12-30, from the RecoverySky app session. Uncommitted, for the SDK session. Nothing in the
SDK was changed by the app session. Read from the source, not verified by running anything.

## Why

The app now lets a person remove their own post from the post's page. The page is under
`EntityProvider`; the same post can be in several entity lists in the store at once: the Feed,
a space's posts, and the author's profile posts.

## What the app needs

### 1. Deleting a post takes it out of every list in the store

Today `useEntityListActions().deleteEntity(listId, { entityId })` deletes on the server and
dispatches `removeEntity({ listId, entityId })` for that one list. The other lists keep the
post until they are fetched again, and a tap on it there opens a post that is gone.

Asked for: after a successful delete, the entity is removed from all lists that hold it (a
reducer that filters every list by `entityId`). The same from `useEntityList().deleteEntity`
and from the entity context's `deleteEntity`, so any of the three leaves the store consistent.

### 2. The entity context's `deleteEntity` reports failure

`useEntityData`'s `handleDeleteEntity` catches the error, calls `handleError` and resolves, so
a caller cannot tell a refused delete from a done one. It also sets the entity to `undefined`
on success, which `useEntity()` documents as "still loading"; `null` ("gone") is what a page
under the provider can act on.

Asked for: it rejects when the request fails, and leaves the entity as it was; on success the
entity becomes `null`.

## What the app does meanwhile

It deletes through `useEntityListActions().deleteEntity` (which does reject) with the list the
post lives in most directly: the space's posts list for a post in a space, else the Feed. The
other lists show the post until their next load. The app does not patch the store by hand.
When (1) ships the app needs no change; when (2) ships it could move to the context's delete.
