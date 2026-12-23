import { BookError, type Level } from "./types.js";

export function invalid(message = "Unexpected market data"): never {
  throw new BookError("invalid", message);
}

/** The same symbol, options or runtime would fail again, so the book has to stop. */
export function reject(message: string): never {
  throw new BookError("rejected", message);
}

// An exchange also answers with errors that pass, such as rate limits. Give up only on the
// ones that are known to be final.
export function refused(reason: unknown, final?: RegExp, retryAfterMs = 0): never {
  const text = String(reason);
  if (final?.test(text)) reject(text);
  throw new BookError("transport", text, { retryAfterMs });
}

export function object(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== "object" || Array.isArray(value)) invalid();
  return value as Record<string, unknown>;
}

export function parse(text: string) {
  try {
    return object(JSON.parse(text));
  } catch {
    return invalid("Expected a JSON object");
  }
}

export function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) invalid();
  return value;
}

export function string(value: unknown) {
  if (typeof value !== "string") invalid();
  return value;
}

export function integer(value: unknown) {
  if (typeof value !== "number" || !Number.isSafeInteger(value)) invalid("Invalid integer");
  return value;
}

const monthDays = [31, 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
const timestamp =
  /^(\d{4})-(\d{2})-(\d{2})T(?:[01]\d|2[0-3]):[0-5]\d:[0-5]\d(?:\.\d+)?(?:Z|[+-](?:[01]\d|2[0-3]):[0-5]\d)$/;

export function rfc3339(value: unknown): number {
  const text = string(value);
  const match = timestamp.exec(text);
  if (!match) invalid("Invalid RFC 3339 timestamp");
  // Validate the original calendar date before Date.parse normalizes it or applies the offset.
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const lastDay = month === 2 && leapYear ? 29 : (monthDays[month - 1] ?? 0);
  if (day < 1 || day > lastDay) invalid("Invalid calendar date");
  return integer(Date.parse(text));
}

export function levels(value: unknown): Level[] {
  return array(value).map((row) => {
    const [price, size] = array(row);
    return [string(price), string(size)];
  });
}
