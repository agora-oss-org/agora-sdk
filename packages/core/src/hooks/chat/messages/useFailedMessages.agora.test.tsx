// New in the Agora fork — no upstream counterpart.
// Agora-only tests: retrying and dropping a failed chat send (divergence #9).
import { describe, it, expect, afterEach, vi } from "vitest";
import { act } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks, makeChatMessage, makeAuthUser } from "../../../test-utils";
import useSendMessage from "./useSendMessage";
import useFailedMessages from "./useFailedMessages";
import { selectMessages, upsertMessage } from "../../../store/slices/chatSlice";

afterEach(() => {
  resetAxiosMocks();
});

const C = "conversation-1";
const SEND_URL = `/test-project/chat/conversations/${C}/messages`;

function setup() {
  return renderHookWithAxios(
    () => ({
      send: useSendMessage({ conversationId: C }),
      ...useFailedMessages({ conversationId: C }),
    }),
    { user: makeAuthUser({ id: "user-1" }) },
  );
}

async function failOneSend(harness: ReturnType<typeof setup>, params = { content: "hi" } as Record<string, unknown>) {
  harness.axiosPrivate.mockError("post", 500, { message: "Internal error" });
  await act(async () => {
    await harness.result.current.send(params).catch(() => undefined);
  });
  const [failed] = selectMessages(C)(harness.store.getState());
  return failed.localId as string;
}

describe("useFailedMessages", () => {
  it("retryMessage sends the same localId and content, and replaces the failed entry", async () => {
    const harness = setup();
    const localId = await failOneSend(harness, { content: "hi", quotedMessageId: "message-0" });
    expect(selectMessages(C)(harness.store.getState())[0].sendFailed).toBe(true);

    harness.axiosPrivate.mockResponse("post", makeChatMessage({ id: "message-1", content: "hi", localId }));
    await act(async () => {
      const delivered = await harness.result.current.retryMessage(localId);
      expect(delivered.id).toBe("message-1");
    });

    const posts = harness.axiosPrivate.calls("post").filter((c) => c.url === SEND_URL);
    expect(posts).toHaveLength(2);
    expect(posts[1].body).toEqual({ localId, content: "hi", quotedMessageId: "message-0" });

    const messages = selectMessages(C)(harness.store.getState());
    expect(messages.map((m) => m.id)).toEqual(["message-1"]);
  });

  it("retryMessage sends the same files again", async () => {
    const harness = setup();
    const file = new File(["x"], "x.txt");
    const localId = await failOneSend(harness, { content: "hi", files: [file] });

    harness.axiosPrivate.mockResponse("post", makeChatMessage({ id: "message-1", localId }));
    await act(async () => {
      await harness.result.current.retryMessage(localId);
    });

    const body = harness.axiosPrivate.calls("post")[1].body as FormData;
    expect(body.get("localId")).toBe(localId);
    expect((body.get("files") as File).name).toBe("x.txt");
  });

  it("retryMessage sends nothing when the first try was delivered after all", async () => {
    const harness = setup();

    // The socket's message:created lands while the HTTP answer is lost.
    (harness.axiosPrivate.instance.post as ReturnType<typeof vi.fn>).mockImplementationOnce(
      async (_url: string, body: any) => {
        harness.store.dispatch(
          upsertMessage(makeChatMessage({ id: "message-1", content: "hi", localId: body.localId })),
        );
        throw new Error("timeout");
      },
    );
    await act(async () => {
      await harness.result.current.send({ content: "hi" }).catch(() => undefined);
    });

    const [confirmed] = selectMessages(C)(harness.store.getState());
    expect(confirmed.id).toBe("message-1");
    expect(confirmed.sendFailed).toBeUndefined();

    await act(async () => {
      const delivered = await harness.result.current.retryMessage(confirmed.localId as string);
      expect(delivered.id).toBe("message-1");
    });
    expect(harness.axiosPrivate.calls("post")).toHaveLength(1);
  });

  it("retryMessage rejects for a localId it has no unsent message for", async () => {
    const harness = setup();
    await expect(harness.result.current.retryMessage("nope")).rejects.toThrow(
      "No unsent message with that localId.",
    );
    expect(harness.axiosPrivate.calls("post")).toHaveLength(0);
  });

  it("a send that reuses a localId still in flight is refused", async () => {
    const harness = setup();
    let finish!: (value: unknown) => void;
    (harness.axiosPrivate.instance.post as ReturnType<typeof vi.fn>).mockReturnValueOnce(
      new Promise((resolve) => (finish = resolve)),
    );
    let first!: Promise<unknown>;
    act(() => {
      first = harness.result.current.send({ content: "hi" });
    });
    const localId = selectMessages(C)(harness.store.getState())[0].localId as string;

    await expect(harness.result.current.send({ content: "hi", localId })).rejects.toThrow(
      "That message is still being sent.",
    );
    expect(harness.axiosPrivate.calls("post")).toHaveLength(1);

    await act(async () => {
      finish({ data: makeChatMessage({ id: "message-1", localId }) });
      await first;
    });
  });

  it("discardFailedMessage drops the entry, and a later retry has nothing to send", async () => {
    const harness = setup();
    const localId = await failOneSend(harness);

    act(() => harness.result.current.discardFailedMessage(localId));
    expect(selectMessages(C)(harness.store.getState())).toEqual([]);

    await expect(harness.result.current.retryMessage(localId)).rejects.toThrow();
    expect(harness.axiosPrivate.calls("post")).toHaveLength(1);
  });
});
