// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie. Licensed under the Apache License, Version 2.0.
// See the LICENSE and NOTICE files.
import type { SendMessageParams } from "../hooks/chat/messages/useSendMessage";

/**
 * What each chat send was asked to post, by `localId`, so a failed one can be sent again
 * with the same `localId` and the same files. The chat store cannot hold it: files are not
 * serializable. A send leaves the list when it succeeds or is discarded.
 */
interface PendingSend {
  conversationId: string;
  params: SendMessageParams;
}

const MAX_PENDING = 50;
const pending = new Map<string, PendingSend>();

export function rememberSend(localId: string, send: PendingSend): void {
  pending.delete(localId);
  pending.set(localId, send);
  // A send confirmed only by the socket is never forgotten, so the list is capped.
  while (pending.size > MAX_PENDING) {
    pending.delete(pending.keys().next().value as string);
  }
}

export function recallSend(localId: string): PendingSend | undefined {
  return pending.get(localId);
}

export function forgetSend(localId: string): void {
  pending.delete(localId);
}
