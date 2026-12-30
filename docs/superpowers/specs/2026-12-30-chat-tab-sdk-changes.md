# Chat: SDK changes asked for by the first app Chat tab

2026-12-30. Written by the RecoverySky app session after building a space's Chat tab on
`@agora-sdk/expo` 2.2.1 (app spec:
`recoverysky-org/app/docs/superpowers/specs/2026-12-29-native-social-space-chat-design.md`).
The app works around none of these. Everything here was read in the 2.2.1 source; none of it
was reproduced against a live server.

Item 1 is the change Jenova asked to have written up. Items 2 and 3 block switching the
app's Community tab on. Items 4 to 7 are smaller.

## 1. Read marks should follow what the reader has seen (requested)

**Today.** `ConversationProvider` marks the conversation read by itself: an effect calls
`mark({ messageId: newestMessageId })` every time the newest confirmed message changes
(`packages/core/src/context/conversation-context.tsx`, the `lastMarkedRef` effect, about
lines 132 to 145). It runs on the first fetch, on every live message, on a confirmed send
and after a reconnect catch-up. Nothing can turn it off, and it knows nothing about the
screen.

**What goes wrong.** A mounted provider is not a reader looking at the newest message.
In the app the Chat tab stays mounted while the person is on the space's Posts or Members
tab, and while they are scrolled up reading older messages. Every message that arrives is
marked read at once. Nothing shows this yet, but the server's record is wrong, so unread
counts and "new messages" lines built later would be wrong from the start. Another client
of the same account also sees the conversation as read.

**Change.**

- `ConversationProvider` takes `autoMarkRead?: boolean`, default `true` so existing clients
  behave as before. With `false` the effect does not run.
- The conversation context exposes `markRead(messageId?: string)`: marks the given message,
  or the newest confirmed one when none is given. It keeps the existing guard (one request
  per conversation and message id, never a `temp-` id, nothing before `projectId`).
- With `autoMarkRead: false` the client calls `markRead()` when the newest message is on
  screen: the list is at the bottom and the screen is focused. The app's Chat tab would do
  exactly that.

**Tests.** With `autoMarkRead: false`, no mark request on fetch, live message, confirmed
send or catch-up; `markRead()` sends one request and a second call for the same message
sends none; the default still marks as today.

**Decide while building.** Whether the default should flip to `false` at the next major.

## 2. Reconnect catch-up misses hidden and edited messages (blocks the tab)

**Today.** On reconnect `handleConnect` calls `catchUpMessages` with the newest held
message's `createdAt`, and that asks only for messages created after it
(`conversation-context.tsx`, about lines 69 to 84 and 147 to 179: `after`, `limit: 100`,
`sort: "asc"`). A `message:deleted`, `message:removed` or `message:updated` missed while
the socket was down is never made up for. A phone in the background normally loses its
socket, so this is routine, not rare: a moderator removes something harmful and whoever had
the conversation open still sees the words until they leave it. That breaks what soft
delete promises.

Two more faults in the same function: it reads one page of 100 and ignores `hasMore`, so a
longer absence leaves a hole in the history; and a failed catch-up is logged and never
tried again.

**Change, either:**

- After a reconnect the SDK reads its whole loaded window again and reconciles: update what
  changed, blank what the server now returns blank, and drop every held message in that
  window the server no longer lists (a removed message is left out of the server's list),
  except entries not yet sent. Follow `hasMore` until caught up.
- Or the server answers which messages were hidden or edited since a given time, and the
  SDK applies that. This is a server change first.

The same pass should notice the reader is no longer a member (item 6).

## 3. A send whose answer is lost can be posted twice (blocks the tab)

Two orderings, one cause: `localId` is the only thing tying the phone's entry to the
server's message, and it does not survive.

- **Answer lost, event arrived.** The socket's `message:created` confirms the entry, then
  the HTTP answer times out and `failOptimisticMessage` finds the entry by `localId` and
  sets `sendFailed` on a delivered message (`packages/core/src/store/slices/chatSlice.ts`,
  about line 470). The app now ignores `sendFailed` on a message with a server id, but the
  SDK should not set it: skip an entry whose id is not `temp-`.
- **Answer and event both lost.** The entry is marked failed. On reconnect the message
  comes back from catch-up with no `localId` (the server echoes it on the event but never
  stores it), so `upsertMessage` adds it beside the failed entry. The sender sees the words
  twice, one marked not sent, and a retry posts them again for everyone.

**Change.**

- Server (note for the server session): store `localId`, return it to the message's author
  in the message list, and answer a second send by the same author with the same `localId`
  with the message it already has.
- SDK: `useSendMessage` accepts an optional `localId` so a retry reuses the first try's
  (`packages/core/src/hooks/chat/messages/useSendMessage.tsx` makes a new one on every
  call, line 67). Better, a `retryMessage(localId)` that resends the failed entry in place.
- SDK: `failOptimisticMessage` skips a confirmed entry (above).

The server's half alone removes the double bubble once the phone has reconnected. A retry
tapped before that is safe only with both halves.

## 4. No way to drop or resend a failed entry

`useSendMessage` always appends a new optimistic entry, and nothing removes a failed one
(`removeMessage` in `chatSlice.ts` is the user-delete blanking, by server id). After a retry
the app hides the old failed entry itself, by `localId`. `retryMessage(localId)` from item 3
covers this; a `discardFailedMessage(localId)` would cover "never mind".

## 5. A failed first page of messages is silent

`ConversationProvider`'s first read reports nothing when it fails. The app tells it apart by
"no messages but `hasMore` still true" and remounts the provider to try again, which also
reads the member list again. Expose `loadFailed` and `refetch()` on the conversation
context, as `useFetchSpaceConversation` got in 2.2.0.

## 6. Membership lost while offline is not caught up

A `member:left` about the reader, or a `conversation:deleted`, that arrives while the
socket is down is never learned. The reader keeps the old stream and every send fails until
they leave the screen. The reconnect pass in item 2 should treat a 403 or 404 on its read as
that event and call the same handlers (`onDeleted`, and an `onLeft` the provider does not
have yet).

## 7. `ConversationProvider` always reads up to 100 members

It does so on every mount, whether or not the client shows a member list. A space's chat
has its own Members tab and does not use it. Make it opt-in or lazy.

## Order

2 first (it touches the soft-delete promise), then 3, then 1. Items 4 to 7 can ride along
with whichever touches the same file.
