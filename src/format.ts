import type { OrderBookView } from "./types.js";

/** How to print prices and sizes. It changes what is shown, never what is sorted or compared.
 * @example
 * const format: LadderFormat = { formatPrice: (price) => `$${price}` };
 */
export interface LadderFormat {
  /** Receives the price text of the view. Without it the text is shown unchanged. */
  readonly formatPrice?: (price: string) => string;
  /** Receives a size as text, or a running total as a number. */
  readonly formatSize?: (quantity: string | number) => string;
}
/** How many decimal places to print, each from 0 to 100. One that you leave out is the largest
 * number of places in any row of the view.
 * @example
 * const decimals: LadderDecimals = { price: 2, size: 5 };
 */
export interface LadderDecimals {
  /** Places for prices. */
  readonly price?: number;
  /** Places for sizes and totals. */
  readonly size?: number;
}

function places(view: OrderBookView, field: "price" | "size", digits: number | undefined) {
  if (digits !== undefined) {
    if (!Number.isInteger(digits) || digits < 0 || digits > 100) {
      throw new RangeError("Decimal places must be an integer from 0 to 100");
    }
    return digits;
  }
  let maxPlaces = 0;
  for (const side of [view.bids, view.asks]) {
    for (const row of side) {
      const text = row[field];
      const dot = text.indexOf(".");
      if (dot !== -1) maxPlaces = Math.max(maxPlaces, text.length - dot - 1);
    }
  }
  return maxPlaces;
}

function fixed(value: string | number, digits: number) {
  if (typeof value === "number") return value.toFixed(digits);
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length <= digits) {
    return digits ? `${whole}.${fraction.padEnd(digits, "0")}` : whole!;
  }
  // Round positive wire decimals directly, without losing sub-tick precision via Number.
  const units = BigInt(whole + fraction.slice(0, digits));
  const rounded = fraction[digits]! >= "5" ? units + 1n : units;
  const text = rounded.toString().padStart(digits + 1, "0");
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
}

/** Print every row with the same number of decimals, so that the columns line up. Name the
 * places yourself if they should not change with the visible levels.
 * @example
 * const format = createLadderFormat(view, { price: 2, size: 4 });
 * return <OrderBookLadder view={view} {...format} />;
 */
export function createLadderFormat(
  view: OrderBookView,
  decimals: LadderDecimals = {},
): Required<LadderFormat> {
  const pricePlaces = places(view, "price", decimals.price);
  const sizePlaces = places(view, "size", decimals.size);
  return {
    formatPrice: (value) => fixed(value, pricePlaces),
    formatSize: (value) => fixed(value, sizePlaces),
  };
}
