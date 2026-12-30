import { describe, it, expect, afterEach } from "vitest";
import { act } from "@testing-library/react";

import { renderHookWithAxios, resetAxiosMocks } from "../../test-utils";
import useFetchReportFile from "./useFetchReportFile";

afterEach(() => {
  resetAxiosMocks();
});

// Agora divergence (#14).
describe("useFetchReportFile", () => {
  it("asks for the file as a blob and resolves to it", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(() => useFetchReportFile());
    const blob = new Blob(["bytes"], { type: "image/png" });
    axiosPrivate.mockResponse("get", blob);
    const { signal } = new AbortController();

    let returned: Blob | undefined;
    await act(async () => {
      returned = await result.current({ reportId: "report-1", fileId: "file-1", signal });
    });

    expect(returned).toBe(blob);
    const [call] = axiosPrivate.calls("get");
    expect(call.url).toBe("/test-project/reports/report-1/files/file-1");
    expect(call.config).toMatchObject({ responseType: "blob", signal });
  });

  it("rejects without a request when an id is missing", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(() => useFetchReportFile());

    await expect(result.current({ reportId: "", fileId: "file-1" })).rejects.toThrow(
      "reportId and fileId are required",
    );
    expect(axiosPrivate.calls("get")).toHaveLength(0);
  });

  it("rejects with the server's error", async () => {
    const { result, axiosPrivate } = renderHookWithAxios(() => useFetchReportFile());
    axiosPrivate.mockError("get", 404, { error: "Not found", code: "report/not-found" });

    await expect(
      result.current({ reportId: "report-1", fileId: "file-1" }),
    ).rejects.toMatchObject({ response: { status: 404 } });
  });
});
