import React from "react";
import { describe, it, expect, vi } from "vitest";

// The provider override is a thin wrapper, so it is tested as a function: call it and read
// the props of the core provider element it returns. No renderer needed.
// vi.hoisted: vi.mock factories are hoisted above ordinary top-level variables.
const { CoreProvider } = vi.hoisted(() => ({ CoreProvider: () => null }));

vi.mock("@agora-sdk/core", () => ({ ReplykeProvider: CoreProvider }));
vi.mock("./AccountManager", () => ({ default: () => null }));
vi.mock("./PushTokenAdapter", () => ({}));
vi.mock("./hooks/useOAuthSignIn", () => ({ default: () => ({}) }));

import { ReplykeProvider, AgoraProvider } from "./index";

type ProviderProps = Parameters<typeof ReplykeProvider>[0];
const call = (props: ProviderProps) =>
  (ReplykeProvider as unknown as (p: ProviderProps) => React.ReactElement<any>)(props);

describe("ReplykeProvider (platform override)", () => {
  // Divergence #1: without this a native app cannot leave the localhost default, because
  // core has no public base-URL setter and the provider prop is the only way in.
  it("forwards baseUrl to core's provider", () => {
    const el = call({ projectId: "proj", baseUrl: "https://host.example/v7", children: null });
    expect(el.type).toBe(CoreProvider);
    expect(el.props.baseUrl).toBe("https://host.example/v7");
  });

  it("forwards projectId and signedToken", () => {
    const el = call({ projectId: "proj", signedToken: "jwt", children: null });
    expect(el.props.projectId).toBe("proj");
    expect(el.props.signedToken).toBe("jwt");
  });

  it("leaves baseUrl undefined when omitted, so core keeps its default", () => {
    const el = call({ projectId: "proj", children: null });
    expect(el.props.baseUrl).toBeUndefined();
  });

  it("AgoraProvider is the same component", () => {
    expect(AgoraProvider).toBe(ReplykeProvider);
  });
});
