// New in the Agora fork — no upstream counterpart.
// Agora-only tests: sign-up and sign-in refused for the whole project (divergence #16).
import { describe, it, expect, afterEach } from "vitest";
import { act } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks } from "../../test-utils";
import useAuth from "./useAuth";
import {
  SignupsClosedError,
  AddressBlockedError,
} from "../../errors/restrictionErrors";

afterEach(() => {
  resetAxiosMocks();
});

async function caught(run: () => Promise<unknown>): Promise<unknown> {
  let error: unknown;
  await act(async () => {
    await run().catch((err) => {
      error = err;
    });
  });
  return error;
}

describe("useAuth — project-wide refusals (Agora)", () => {
  it("signUpWithEmailAndPassword rejects with SignupsClosedError", async () => {
    const { result, axiosPublic } = renderHookWithAxios(() => useAuth(), { projectId: "p" });
    axiosPublic.mockError("post", 403, {
      error: "Account creation is closed.",
      code: "auth/signups-closed",
    });

    const error = await caught(() =>
      result.current.signUpWithEmailAndPassword({ email: "a@b.com", password: "pw" }),
    );

    expect(error).toBeInstanceOf(SignupsClosedError);
    expect(error).toMatchObject({ code: "auth/signups-closed", message: "Account creation is closed." });
    expect(axiosPublic.calls("post")).toHaveLength(1);
  });

  it("signInWithEmailAndPassword rejects with AddressBlockedError", async () => {
    const { result, axiosPublic } = renderHookWithAxios(() => useAuth(), { projectId: "p" });
    axiosPublic.mockError("post", 403, {
      error: "This network is blocked.",
      code: "security/address-blocked",
    });

    const error = await caught(() =>
      result.current.signInWithEmailAndPassword({ email: "a@b.com", password: "pw" }),
    );

    expect(error).toBeInstanceOf(AddressBlockedError);
    expect(error).toMatchObject({ code: "security/address-blocked" });
    expect(axiosPublic.calls("post")).toHaveLength(1);
  });

  it("still rejects with a plain Error for any other failure", async () => {
    const { result, axiosPublic } = renderHookWithAxios(() => useAuth(), { projectId: "p" });
    axiosPublic.mockError("post", 401, { error: "Invalid credentials", code: "auth/invalid" });

    const error = await caught(() =>
      result.current.signInWithEmailAndPassword({ email: "a@b.com", password: "pw" }),
    );

    expect(error).toBeInstanceOf(Error);
    expect(error).not.toBeInstanceOf(AddressBlockedError);
    expect(error).not.toBeInstanceOf(SignupsClosedError);
  });
});
