import type { OrderBookView } from "./types.js";

/** Display callbacks for ladder rows. Raw price and size use strings, totals use numbers.
 * @example const format: LadderFormat = {formatPrice: price => `$${price}`};
 */
export interface LadderFormat {
  readonly formatPrice?: (price: string) => string;
  readonly formatSize?: (quantity: string | number) => string;
}
/** Fixed decimal places, independently inferred from visible rows when omitted.
 * @example const decimals: LadderDecimals = {price:2,size:5};
 */
export interface LadderDecimals {
  readonly price?: number;
  readonly size?: number;
}

function places(view: OrderBookView, field: "price" | "size", digits: number | undefined) {
  if (digits !== undefined) {
    if (!Number.isInteger(digits) || digits < 0 || digits > 100)
      throw new RangeError("Decimal places must be an integer from 0 to 100");
    return digits;
  }
  let max = 0;
  for (const side of [view.bids, view.asks])
    for (const row of side) {
      const text = row[field],
        dot = text.indexOf(".");
      if (dot !== -1) max = Math.max(max, text.length - dot - 1);
    }
  return max;
}
function fixed(value: string | number, digits: number) {
  if (typeof value === "number") return value.toFixed(digits);
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length <= digits)
    return digits ? `${whole}.${fraction.padEnd(digits, "0")}` : whole!;
  // Round positive wire decimals directly, without losing sub-tick precision via Number.
  const units = BigInt(whole + fraction.slice(0, digits)) + (fraction[digits]! >= "5" ? 1n : 0n);
  const text = units.toString().padStart(digits + 1, "0");
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
}
/** Build fixed decimal display callbacks for both sides. Does not alter raw values or keys.
 * @example const format = createLadderFormat(view,{price:2,size:4});
 */
export function createLadderFormat(
  view: OrderBookView,
  decimals: LadderDecimals = {},
): Required<LadderFormat> {
  const price = places(view, "price", decimals.price),
    size = places(view, "size", decimals.size);
  return { formatPrice: (value) => fixed(value, price), formatSize: (value) => fixed(value, size) };
}
