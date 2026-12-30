import { describe, it, expect } from "vitest";

import { makeChatMessage } from "../test-utils";
import { blankHiddenChatMessage, blankHiddenReferences } from "./hideChatMessage";

// Agora divergence (#9).
describe("hideChatMessage", () => {
  const message = makeChatMessage({
    id: "m1",
    content: "words",
    metadata: { a: 1 },
    mentions: [{ id: "u1" } as never],
  });

  it("blanks a deleted message and stamps when it was deleted", () => {
    const blank = blankHiddenChatMessage(message, {
      kind: "deleted",
      userDeletedAt: "2024-01-02T00:00:00.000Z",
    });
    expect(blank).toMatchObject({
      id: "m1", content: null, gif: null, mentions: [], metadata: {},
      userDeletedAt: "2024-01-02T00:00:00.000Z",
    });
    expect(blank.files).toBeUndefined();
    expect(message.content).toBe("words"); // the input is not changed
  });

  it("blanks a removed message and marks it removed", () => {
    const blank = blankHiddenChatMessage(message, { kind: "removed" });
    expect(blank).toMatchObject({ content: null, moderationStatus: "removed" });
    expect(blank.userDeletedAt).toBe(message.userDeletedAt);
  });

  it("blanks only the copy that is the hidden message, and answers null for none", () => {
    const other = makeChatMessage({ id: "m9", content: "kept" });
    const holder = makeChatMessage({ id: "m2", quotedMessage: message, parentMessage: other });

    const updated = blankHiddenReferences(holder, "m1", { kind: "removed" })!;
    expect(updated.quotedMessage?.content).toBeNull();
    expect(updated.parentMessage?.content).toBe("kept");

    expect(blankHiddenReferences(holder, "nobody", { kind: "removed" })).toBeNull();
    expect(blankHiddenReferences(makeChatMessage({ id: "m3" }), "m1", { kind: "removed" })).toBeNull();
  });
});
