// Modified from the original @replyke/core source.
// Modifications Copyright 2026 Jenova Marie — export useFetchReportFile (divergence #14).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
export { default as useCreateReport } from "./useCreateReport";
export { default as useFetchModeratedReports } from "./useFetchModeratedReports";
export { default as useHandleSpaceEntityReport } from "./useHandleSpaceEntityReport";
export { default as useHandleSpaceCommentReport } from "./useHandleSpaceCommentReport";
export { default as useHandleSpaceChatReport } from "./useHandleSpaceChatReport";

export type {
  UseCreateReportProps,
  CreateReportProps,
  CreateCommentReportProps,
  CreateEntityReportProps,
  CreateMessageReportProps,
  ReportTargetType,
} from "./useCreateReport";
export type {
  FetchModeratedReportsParams,
  ReportUserReport,
  Report,
} from "./useFetchModeratedReports";
export type {
  HandleSpaceEntityReportParams,
  HandleReportResponse,
} from "./useHandleSpaceEntityReport";
export type { HandleSpaceCommentReportParams } from "./useHandleSpaceCommentReport";
export type { HandleSpaceChatReportParams } from "./useHandleSpaceChatReport";
export { default as useFetchReportFile } from "./useFetchReportFile";
export type {
  ReportedFile,
  ReportWithFiles,
  FetchReportFileParams,
} from "./useFetchReportFile";
