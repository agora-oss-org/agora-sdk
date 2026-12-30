# Chat: what the server work leaves for the SDK

2026-12-30. Written from the RecoverySky app session, after agora-server's branch
`fix/chat-sdk-contract` made the server agree with this SDK for standard chat. The rule there
was "the SDK is the source of truth, fix the server", so nothing in this repo was changed.
These are the items the server cannot resolve. None is built. Uncommitted, for Jenova.

Checked against v2.1.1 (`a2d22eb6`) by reading the source, never by running a client. The
server side of each item, with file and line, is in agora-server on that branch:
`docs/superpowers/specs/2026-12-29-chat-sdk-contract-audit.md`, section "Not fixed here",
"SDK or app only".

## Needed for a space's Chat tab

1. **An expired token on an idle phone never reconnects.**
   `packages/core/src/context/chat-context.tsx` creates the socket (`io(socketUrl, …)`,
   line 297) and has no `connect_error` handler. socket.io-client stops reconnecting after
   any refused handshake. The server now tells the two cases apart: a bad or expired token is
   refused at once, and a server error closes the transport after 2 to 5 seconds so the
   client's own reconnect runs. So the missing half is here: on `connect_error`, refresh the
   access token once, set it on the socket's auth, and connect again; give up after one
   failed refresh and report it, so nothing loops. Until then the app shows "Reconnecting…"
   with a tap to try again.

2. **`useFetchSpaceConversation` hides its failure.**
   It catches every error and answers `conversation: null, loading: false`, the same as
   before it started, and has no refetch. A screen cannot tell "not loaded" from "failed" or
   retry. Wanted: an `error` (or `loadFailed`, as `useAppNotifications` got) and a `refetch`.
   The app plans to call the endpoint through `useAxiosPrivate` until then.

3. **The chat store outlives `ChatProvider`.**
   The store is a module singleton, so a provider mounted for one space and then another
   starts with the first one's messages and typing state. Wanted: the provider clears its
   slice on unmount, or exports an action that does. The app clears it by hand for now.

4. **Who may post cannot be read from the conversation.**
   `currentMember.role` is the conversation's (admin or member) and cannot say "moderator",
   and in a space where only admins post, the space's moderators may. The server decides
   from the space. An app must read the space's `memberPermissions.canPost`. Nothing to fix
   if that is the intended source; worth a line in the chat docs.

## The chat inbox (not a space's Chat tab)

5. **`createGroup` should dispatch `insertConversationPreview`.**
   (`hooks/chat/conversations/useConversations.tsx`.) It prepends without a check, so when
   the creator's own `conversation:created` arrives first the group is listed twice and the
   admin role is lost. The server's `POST /chat/conversations` now returns the full preview
   (`currentMember`, `unreadCount`, `otherMembers`, `memberCount`), so the response can go
   through the same reducer as the event.

6. **`conversation:created` should refetch the unread summary.**
   (`chat-context.tsx`, line 515.) Someone added to a group that already has messages gets
   the row, and a total badge that misses them. `scheduleUnreadSummaryRefetch()` exists.

7. **`message:deleted` does not update an open inbox's `lastMessage`.**
   (`chat-context.tsx`, line 376: it updates the message, not the preview.) The old words
   stay in the inbox row until a refetch. The server sends the event to the conversation's
   room only, so a full fix needs the server to send it to members' own rooms as well; say
   if you want that.

## Reports

8. **The space report-handling hooks answer success and do nothing.**
   `useHandleSpaceEntityReport` and `useHandleSpaceCommentReport`
   (`packages/core/src/hooks/reports/`, and `handleEntityReport` / `handleCommentReport` in
   `packages/js` and `packages/node`) send the report's id in the path where the server's
   route reads the content's id. Decide which side is right before changing either: under
   "the SDK is the source of truth" this may be a server fix. It is listed in the audit as a
   server follow-up for that reason. Entity and comment reports also carry no space, so a
   space's moderators never see them; the server can take the space from the content.

9. **New, additive: a report's `files`.**
   Each item of `GET /reports/moderated` now has `files` (id, type, size, dimensions, no
   address), and `GET /reports/:id/files/:fileId` streams one to whoever may read that
   report. No hook reads either yet. The response is an attachment with `no-store`; a client
   fetches it with the bearer and shows it from a blob.

## What changed on the server that a client will notice

- **Deleting a message hides it and never erases it.** A deleted message arrives blank
  (no content, gif, mentions, metadata or files), to its author too. A reaction, quote,
  reply or report on one is refused. Wording in an app must not promise erasure.
- **Deleting a whole conversation is a soft delete too.** Afterwards every route answers as
  for a missing conversation. A space's Chat opens a new, empty conversation; a direct chat
  between the same two people starts a new one. The old one never comes back.
- **A thread reply to a thread reply is refused** (`chat/invalid-parent`). **An edit that
  empties a message is refused** (`chat/empty-message`). **A reaction being added must be one
  visible character**; older longer ones can still be removed.
- **Leaving, being removed or being banned from a space ends its chat at once**: `member:left`
  is sent and the socket is taken out of the room.
- **Stored image variants have server-chosen file names**; the client's names stay the keys
  of `variants`. An uncommon file extension is dropped from a file's address.
- **`GET /reports/moderated` has the SDK's meaning** (open reports grouped by target). The
  old list moved to `GET /reports/resolved`.

## Secure chat

- **The server now refuses a token minted for another project** on every secure-chat route
  and at the socket handshake. This client already sends matching values (read, not run).
- **Creating a conversation or adding a member names only people and devices of the
  project, and each Welcome's device must belong to someone being added** (the creator
  counts on create). One `404 secure-chat/recipient-not-found` otherwise. A future
  multi-device `addMember` must send one request per device owner.
- **Typing needs `join:secure-conversation` first** and an active member row.
- Still open on the server: a removed member's socket stays in the room until it disconnects.

## Added 2026-12-30, after the server's inbox change

Read against v2.2.0 (`dfd3bccf`), not run. The server half of item 7 is built on agora-server
branch `fix/inbox-delete-event` (not merged or deployed when this was written): when a hidden
message may be the one an inbox row shows (fewer than 5 newer top-level messages), the server
also sends `message:deleted` or `message:removed` to each member's own room, same payload as
the conversation room gets, to members who still have access. It can arrive for a message
the row is not showing, so a client matches on `messageId` and ignores the rest.

What that leaves here:

10. **`message:removed` never touches the inbox row.**
    The handler in `packages/core/src/context/chat-context.tsx` updates the message in an open
    conversation and leaves the preview's `lastMessage` alone, so a moderator-removed
    message's words stay in an open inbox until a refetch, even with the server change. After
    a removal the server's inbox answers with the previous visible message, so the handler
    should refetch that row's preview (or blank it), for a row whose `lastMessage.id` matches.

11. **A quote of a deleted message keeps the quoted words.**
    `message:deleted` blanks the message itself, never a `quotedMessage` or `parentMessage`
    copy of it held by another message or by an inbox row's `lastMessage`. The server already
    serves those blank on the next read. The handlers for `message:deleted` and
    `message:removed` should also blank any loaded message, and any preview `lastMessage`,
    whose `quotedMessage.id` or `parentMessage.id` is the hidden one. If the SDK would rather
    be told, say so and the server can emit for those too.

12. **`message:created` can arrive after the delete event of the same message** (a send
    racing a delete, a short window; open on the server). A handler that inserts on
    `message:created` without checking would bring the words back. Worth a guard: ignore, or
    blank, a created message whose id was hidden a moment ago, until the server closes it.

13. **An edit does not reach an open inbox.** `message:updated` goes to the conversation's
    room only, so an inbox row keeps an edited newest message's old words until a refetch.
    Stale text, not a broken delete promise; the server would have to send new words to
    members' own rooms. Left as is unless you want it.
