import { usedPlacesOf } from "./book.js";
import type { OrderBookView, PriceLevel } from "./types.js";

// Equal steps are the same array, so a component that selects them renders only when they change.
const known = new Map<string, readonly string[]>();

/** Steps for `grouping` that suit a market: 1 and 5 times powers of ten, coarser than the last
 * decimal of its prices, and with room for six groups per side. There are at most five, the finest
 * first.
 *
 * Pass a view with a few hundred levels and without grouping, because the default of 20 is often
 * too few for any step. The steps change when the market moves, and there are none without prices.
 * For a menu, keep the first ones that are not empty, or a choice can vanish while somebody makes
 * it.
 * @example
 * const steps = groupingSteps(book.getView({ levels: 500 })); // ["0.5", "1", "5"]
 * const view = book.getView({ grouping: steps[0] });
 */
export function groupingSteps({ bids, asks }: OrderBookView): readonly string[] {
  const steps: string[] = [];
  if (bids.length && asks.length) {
    const span = (side: readonly PriceLevel[]) =>
      Math.abs(Number(side.at(-1)!.price) - Number(side[0]!.price));
    // A little more, or 0.3 would not have room for six steps of 0.05.
    const room = (Math.min(span(bids), span(asks)) / 6) * (1 + 1e-6);
    let places = 0;
    for (const side of [bids, asks]) {
      for (const { price } of side) places = Math.max(places, usedPlacesOf(price));
    }
    const add = (digit: number, power: number) => {
      const step = digit * 10 ** power;
      if (step <= room) steps.push(step.toFixed(Math.max(0, -power)));
    };
    // From 0.05 up, where the prices have two decimals.
    for (let power = -places; 5 * 10 ** power <= room; power++) {
      add(5, power);
      add(1, power + 1);
    }
  }
  const latest = steps.slice(-5);
  const key = latest.join();
  if (!known.has(key)) known.set(key, latest);
  return known.get(key)!;
}
