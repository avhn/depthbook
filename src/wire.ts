import { BookError, type Level } from "./types.js";

export function invalid(message = "Malformed public market data"): never {
  throw new BookError("invalid", message);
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
  return Array.isArray(value) ? value : invalid();
}
export function string(value: unknown) {
  return typeof value === "string" ? value : invalid();
}
export function integer(value: unknown) {
  return typeof value === "number" && Number.isSafeInteger(value)
    ? value
    : invalid("Invalid integer");
}
export function levels(value: unknown): Level[] {
  return array(value).map((row) => {
    const [price, size] = array(row);
    return [string(price), string(size)];
  });
}
