import { appError, text } from "./http-utils.js";

export const paperOperations = Object.freeze({
  SLIP: "/api/paper/slips",
  BATCH: "/api/paper/slips/batch",
  COLLECTION: "/api/paper/collections",
});

export function submissionIdentity(actor, operation, key) {
  if (!Object.hasOwn(paperOperations, operation))
    throw appError("Unknown financial operation");
  if (
    typeof key !== "string" ||
    key.length < 8 ||
    key.length > 180 ||
    !key.trim()
  )
    throw appError("Idempotency-Key must contain 8–180 characters");
  // Preserve the existing PostgreSQL collection receipt namespace.
  const scopedKey = operation === "COLLECTION" ? `${actor}:${key}` : key;
  return `${actor}:${paperOperations[operation]}:${scopedKey}`;
}

export function itemDescription(value) {
  if (value == null) return null;
  if (
    typeof value !== "string" ||
    value.length > 500 ||
    value.includes("\u0000")
  )
    throw appError(
      "Item description must be text of at most 500 characters without NUL",
    );
  return value;
}

export const cancellationReason = (value) => {
  const reason = text(value, "Resolution reason", 500);
  if (reason.includes("\u0000"))
    throw appError("Resolution reason cannot contain NUL");
  return reason;
};
