# Hand-off: pictures on a post created through an entity list

2026-12-30, from the RecoverySky app session (Jenova asked for this note). Uncommitted, for
the SDK session to pick up. Nothing in the SDK was changed by the app session.

## Why

The app's composer is gaining pictures: up to 4 per post, chosen from the phone's photo
library and sent with the post (app design:
`recoverysky-org/app/docs/superpowers/specs/2026-12-30-native-social-post-media-design.md`).

The composer creates a post through an entity list, so the new post appears at the top of the
Feed (or of a space's posts) without a refetch:

- `useEntityList({ listId }).createEntity(props)` for the Feed
- `useEntityListActions().createEntity(listId, options)` for a space's posts

Neither can send pictures. Only the standalone `useCreateEntity` can, and a post made with it
is not put in any list. Jenova's rule for this app is "fix the SDK, don't work around it", so
the app will not create with `useCreateEntity` and patch the list by hand.

## What the app needs

### 1. The list's create takes `images` (required)

`EntityListCreateEntityProps` (`hooks/entity-lists/useEntityList.ts`) and `CreateEntityOptions`
(`hooks/entity-lists/useEntityListActions.ts`) gain the two fields `CreateEntityProps` already
has in `hooks/entities/useCreateEntity.tsx`:

```ts
images?: { files: UniversalFile[]; options?: UploadImageOptions }
files?: { files: UniversalFile[]; options?: { pathParts?: string[] } }
```

Behaviour the app relies on:

- With no images and no files, the request is the JSON one it is today. Nothing changes for
  existing callers.
- With either, the request is `multipart/form-data` to the same `POST /:projectId/entities`,
  with the field names `useCreateEntity` uses today (`images.files`, `images.options`, and
  JSON-encoded `attachments`, `keywords`, `mentions`, `location`, `metadata`). `title`,
  `content`, `spaceId`, `sourceId`, `foreignId` and `mentions` must all still be sent: the app
  sends a title, mentions and a space id together with pictures.
- The entity that comes back carries `files`, and that is the entity put in the list
  (`addEntity`), so the new post shows its pictures at once.
- A failed request rejects, as today. The app keeps the person's words and chosen pictures
  and shows its own message.

Where the work is, as the app session reads it (not verified by running anything):

- `store/api/entityListsApi.ts`, the `createEntity` mutation, sends `body` as JSON through the
  RTK Query base query. It needs a multipart branch, or the hook can build the `FormData`.
  The form-building code in `useCreateEntity.tsx` (the "DECISION POINT: JSON vs FormData"
  block, including the React Native `{ uri, type, name }` file shape) is the thing to share,
  so the two paths cannot drift.
- `useEntityListActions.createEntity` copies fields one by one into the mutation and would
  drop the new ones unless they are added there.

### 2. Uploads are exempt from the default request timeout (please confirm)

`config/axios.ts` exempts uploads from the 30 s default (divergence #11). The list's create
goes through RTK Query, not that axios instance. Four phone photos on a slow connection can
take longer than 30 s. Please confirm what timeout a multipart list create gets, and exempt
it the same way if it has one.

### 3. `files` on reads (please confirm)

The app will ask for `include: ["user", "space", "files"]` on list fetches and
`include: ["user", "files"]` on `EntityProvider`. `EntityInclude` already lists `"files"`.
Please confirm both paths pass it through and that each returned file has
`image.variants.<name>.publicPath` and `originalPath` as https addresses. The app draws a
picture only from those, never from `attachments`.

## Things noticed while reading, not requests

- The Agora server's create route (`agora-server/apps/api/src/routes/entities.ts`) reads
  `images.files` from the form. The app session found no handling of `files.files` there, so
  the non-image `files` upload may do nothing on this server. The app does not need it.
- The server sets no limit on how many images one post carries. The app holds it to 4.
- The app also stores a GIF on a post as one item in `attachments`
  (`{ type: "gif", gifUrl, gifPreviewUrl, altText, aspectRatio, ... }`, the fields a comment's
  `gif` has). That needs nothing from the SDK; it is noted so nobody is surprised by it.

## What the app session will do with it

Part 3 of the app's plan (pictures) starts once this is in a linked or published SDK. Parts 1
and 2 (a title, a GIF) need nothing from the SDK and are being built now.
