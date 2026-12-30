// New in the Agora fork — no upstream counterpart (divergence #14).
// Copyright 2026 Jenova Marie.
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { useCallback } from "react";
import useProject from "../projects/useProject";
import useAxiosPrivate from "../../config/useAxiosPrivate";
import type { Report } from "./useFetchModeratedReports";

/** A file of a reported chat message, as the Agora server lists it: no address. */
export interface ReportedFile {
  id: string;
  /** "image" | "video" | "document" | "other" */
  type: string;
  mimeType: string | null;
  /** Bytes. */
  size: number;
  /** Images only. */
  width: number | null;
  height: number | null;
}

/**
 * A report as the Agora server's `GET /reports/moderated` answers it: upstream's `Report`
 * plus the reported message's `files`. Empty for an entity or comment report, and for a
 * login that may not open files.
 */
export type ReportWithFiles = Report & { files?: ReportedFile[] };

export interface FetchReportFileParams {
  reportId: string;
  fileId: string;
  /** Aborts the download. */
  signal?: AbortSignal;
}

/**
 * Hook to download one file of a reported message, for whoever may read that report.
 *
 * The server sends the bytes as an attachment that must not be cached, and gives no address
 * for the file, so it cannot go in an `<img src>` directly: show it from the returned Blob.
 *
 * @example
 * const fetchReportFile = useFetchReportFile();
 *
 * const blob = await fetchReportFile({ reportId: report.id, fileId: file.id });
 * const url = URL.createObjectURL(blob); // revoke it when the image is gone
 */
function useFetchReportFile(): (params: FetchReportFileParams) => Promise<Blob> {
  const { projectId } = useProject();
  const axios = useAxiosPrivate();

  return useCallback(
    async ({ reportId, fileId, signal }: FetchReportFileParams) => {
      if (!projectId) {
        throw new Error("No projectId available.");
      }

      if (!reportId || !fileId) {
        throw new Error("reportId and fileId are required");
      }

      const response = await axios.get(
        `/${projectId}/reports/${reportId}/files/${fileId}`,
        { responseType: "blob", signal }
      );

      return response.data as Blob;
    },
    [projectId, axios]
  );
}

export default useFetchReportFile;
