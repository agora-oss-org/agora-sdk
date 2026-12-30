// New in the Agora fork — no upstream counterpart.
// Copyright 2026 Jenova Marie — typed outcomes for the Agora server's project-wide refusals,
// and the one place a refused response is turned into a typed error (divergence #16).
// Licensed under the Apache License, Version 2.0. See the LICENSE and NOTICE files.
import { SUSPENDED_ERROR_CODE, SuspendedError } from "./SuspendedError";
import {
  normalizeRestrictionCategory,
  normalizeRestrictionKind,
  type RestrictionRef,
} from "../interfaces/models/Restriction";

export const SIGNUPS_CLOSED_ERROR_CODE = "auth/signups-closed";
export const ADDRESS_BLOCKED_ERROR_CODE = "security/address-blocked";

/** The parts of the refused response these errors keep, so `err.response?.data?.code` still reads. */
type RefusedResponse = { status?: number; data?: any } | undefined;

/**
 * Account creation is closed for this project. Arrives on sign-up and on a first OAuth or
 * external sign-in. Not a reason to refresh a token or to retry.
 */
export class SignupsClosedError extends Error {
  readonly code: typeof SIGNUPS_CLOSED_ERROR_CODE = SIGNUPS_CLOSED_ERROR_CODE;
  readonly status = 403;
  readonly response: RefusedResponse;

  constructor({ message, response }: { message?: string; response?: RefusedResponse } = {}) {
    super(message ?? "Account creation is closed for this project.");
    this.name = "SignupsClosedError";
    this.response = response;
    Object.setPrototypeOf(this, SignupsClosedError.prototype);
  }
}

/**
 * The caller's network is blocked for this project. Can arrive on any request. Not a reason
 * to refresh a token or to retry.
 */
export class AddressBlockedError extends Error {
  readonly code: typeof ADDRESS_BLOCKED_ERROR_CODE = ADDRESS_BLOCKED_ERROR_CODE;
  readonly status = 403;
  readonly response: RefusedResponse;

  constructor({ message, response }: { message?: string; response?: RefusedResponse } = {}) {
    super(message ?? "This network is blocked for this project.");
    this.name = "AddressBlockedError";
    this.response = response;
    Object.setPrototypeOf(this, AddressBlockedError.prototype);
  }
}

const hasCode = (err: unknown, code: string): boolean =>
  typeof err === "object" && err !== null && (err as { code?: unknown }).code === code;

/** Narrows by `code` too, so it also matches the error after Redux has serialized it. */
export function isSignupsClosedError(err: unknown): err is SignupsClosedError {
  return err instanceof SignupsClosedError || hasCode(err, SIGNUPS_CLOSED_ERROR_CODE);
}

export function isAddressBlockedError(err: unknown): err is AddressBlockedError {
  return err instanceof AddressBlockedError || hasCode(err, ADDRESS_BLOCKED_ERROR_CODE);
}

/** Reads the `restriction` field of a `user/suspended` body; `null` when the server sent none. */
export function readRestrictionRef(data: any): RestrictionRef | null {
  const raw = data?.restriction;
  if (!raw || typeof raw !== "object") return null;
  return {
    id: typeof raw.id === "string" ? raw.id : null,
    kind: normalizeRestrictionKind(raw.kind),
    category: normalizeRestrictionCategory(raw.category),
  };
}

/** Builds the SuspendedError for a `403 user/suspended` body. */
export function suspendedErrorFromBody(data: any): SuspendedError {
  return new SuspendedError({
    message: data?.error,
    reason: data?.reason ?? null,
    endDate: data?.endDate ?? null,
    restriction: readRestrictionRef(data),
  });
}

/**
 * The typed error for a refused response, or `null` when it is not one of these refusals.
 * All three are 403s, so none of them reaches the 401 token refresh.
 */
export function toRefusalError(
  status: number | undefined,
  data: any,
): SuspendedError | SignupsClosedError | AddressBlockedError | null {
  if (status !== 403) return null;
  const response = { status, data };
  switch (data?.code) {
    case SUSPENDED_ERROR_CODE:
      return suspendedErrorFromBody(data);
    case SIGNUPS_CLOSED_ERROR_CODE:
      return new SignupsClosedError({ message: data?.error, response });
    case ADDRESS_BLOCKED_ERROR_CODE:
      return new AddressBlockedError({ message: data?.error, response });
    default:
      return null;
  }
}

/**
 * A project-wide refusal (sign-ups closed, network blocked) out of whatever was caught: the
 * typed error itself, a raw refused response, or the `{ code, message }` Redux keeps of a
 * thrown error. `null` for anything else.
 */
export function asProjectRefusal(err: any): SignupsClosedError | AddressBlockedError | null {
  if (err instanceof SignupsClosedError || err instanceof AddressBlockedError) return err;
  const fromResponse = toRefusalError(err?.response?.status, err?.response?.data);
  if (fromResponse instanceof SignupsClosedError || fromResponse instanceof AddressBlockedError) {
    return fromResponse;
  }
  if (err?.code === SIGNUPS_CLOSED_ERROR_CODE) {
    return new SignupsClosedError({ message: err?.message });
  }
  if (err?.code === ADDRESS_BLOCKED_ERROR_CODE) {
    return new AddressBlockedError({ message: err?.message });
  }
  return null;
}
