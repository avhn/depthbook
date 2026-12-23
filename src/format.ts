import { usedPlacesOf } from "./book.js";
import type { OrderBookView } from "./types.js";

/** How to print prices and sizes. It changes what is shown, never what is sorted or compared.
 * @example
 * const format: LadderFormat = { formatPrice: (price) => `$${price}` };
 */
export interface LadderFormat {
  /** Receives the price text of the view, or a spread in plain digits. Without it the text is
   * shown unchanged. */
  readonly formatPrice?: ((price: string) => string) | undefined;
  /** Receives a size as text, or a running total as a number. */
  readonly formatSize?: ((size: string | number) => string) | undefined;
}
/** How many decimal places to print, each from 0 to 100. Leave one out to print as many as the
 * rows of the view need, without the zeros that some exchanges append.
 * @example
 * const decimals: LadderDecimals = { price: 2, size: 5 };
 */
export interface LadderDecimals {
  /** Places for prices. */
  readonly price?: number | undefined;
  /** Places for sizes and totals. */
  readonly size?: number | undefined;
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
    for (const row of side) maxPlaces = Math.max(maxPlaces, usedPlacesOf(row[field]));
  }
  return maxPlaces;
}

/** A number with so many decimals, whatever its size. @internal */
export function fixed(value: string | number, digits: number): string {
  // Not toFixed, which would round 1.005 down. As a binary number it is a little less.
  if (typeof value === "number") {
    return Number.isFinite(value) ? fixed(plain(value), digits) : String(value);
  }
  // Only a spread can be negative.
  if (value.startsWith("-")) return `-${fixed(value.slice(1), digits)}`;
  const [whole, fraction = ""] = value.split(".");
  if (fraction.length <= digits) {
    return digits ? `${whole}.${fraction.padEnd(digits, "0")}` : whole!;
  }
  // A number could not hold all digits of some exchanges.
  const units = BigInt(whole + fraction.slice(0, digits));
  const rounded = fraction[digits]! >= "5" ? units + 1n : units;
  const text = rounded.toString().padStart(digits + 1, "0");
  return digits ? `${text.slice(0, -digits)}.${text.slice(-digits)}` : text;
}

/** The words of a component, in English where there is no other. @internal */
export function translate<T extends object>(
  english: T,
  labels: { readonly [K in keyof T]?: T[K] | undefined } = {},
): T {
  const given = Object.entries(labels).filter(([, word]) => word !== undefined);
  return { ...english, ...Object.fromEntries(given) };
}

/** A number in plain digits. JavaScript would print a small one as 1e-7. @internal */
export function plain(value: number): string {
  if (value < 0) return `-${plain(-value)}`;
  const [digits = "", exponent] = String(value).split("e");
  if (!exponent) return digits;
  const [whole = "", fraction = ""] = digits.split(".");
  const power = Number(exponent);
  return power < 0
    ? `0.${whole.padStart(-power, "0")}${fraction}`
    : whole + fraction.padEnd(power, "0");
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
): {
  readonly formatPrice: (price: string) => string;
  readonly formatSize: (size: string | number) => string;
} {
  const pricePlaces = places(view, "price", decimals.price);
  const sizePlaces = places(view, "size", decimals.size);
  return {
    // Rows in steps of 10 have no decimals, but the spread between them still does.
    formatPrice: (value) =>
      fixed(value, decimals.price ?? Math.max(pricePlaces, usedPlacesOf(value))),
    formatSize: (value) => fixed(value, sizePlaces),
  };
}
