import { Book } from "./book.js";
import { plain } from "./format.js";
import {
  BookError,
  type Cancel,
  type Level,
  type OrderBookView,
  type ViewOptions,
} from "./types.js";

/** One price and the size at it. Text keeps its digits. A number is written out in plain ones, so
 * `1e-7` becomes `0.0000001`, but digits that it has already lost do not come back.
 * @example
 * const levels: ManualLevel[] = [["10.50", "2"], [10.4, 0.5]];
 */
export type ManualLevel = readonly [price: string | number, size: string | number];
/** Every level that there is, on both sides and in any order. If a price comes twice, the last one
 * counts, and a size of zero means that there is nothing.
 * @example
 * const prices: ManualPrices = { bids: [["99", "2"]], asks: [["101", "1"]] };
 */
export interface ManualPrices {
  /** All bids. An empty list if nobody wants to buy. */
  readonly bids: readonly ManualLevel[];
  /** All asks. An empty list if nobody wants to sell. */
  readonly asks: readonly ManualLevel[];
}
/** An order book that you fill yourself. The methods do not use `this`, so you can pass them
 * around.
 * @example
 * const view = useSyncExternalStore(
 *   manual.subscribe,
 *   () => manual.getView({ levels: 10 }),
 *   () => null,
 * );
 */
export interface ManualBook {
  /** Show these prices instead of the ones before. If one of them cannot be read, the book is
   * cleared and this throws a `BookError` with the code `invalid`. */
  readonly replace: (prices: ManualPrices) => void;
  /** Take the prices away, because the connection is lost or another market is next. */
  readonly clear: () => void;
  /** Read prices. Null before the first `replace` and after `clear`. A market without orders is
   * not null, but a view with two empty sides. The same object until the book changes. Throws if
   * `levels` is not a positive integer or `grouping` is not positive decimal text. */
  readonly getView: (options?: ViewOptions) => OrderBookView | null;
  /** Be told about changes, before `replace` or `clear` returns. If a listener changes the book
   * itself, the ones after it hear only of the newest state. What a listener throws is logged. */
  readonly subscribe: (listener: () => void) => Cancel;
}

function textOf(value: string | number) {
  return typeof value === "number" ? plain(value) : value;
}

// Text would come apart into its letters: "12" is not the price 1 with the size 2.
function levelOf(level: ManualLevel): Level {
  if (!Array.isArray(level)) {
    throw new BookError("invalid", `Invalid level ${JSON.stringify(level)}, use [price, size]`);
  }
  return [textOf(level[0]), textOf(level[1])];
}

// Only real lists, and by their index. A list with methods of its own could leave levels out.
function levelsOf(side: readonly ManualLevel[]) {
  if (!Array.isArray(side)) throw new TypeError("Not a list");
  return Array.from({ length: side.length }, (_, index) => levelOf(side[index] as ManualLevel));
}

/** Create a book for prices that your app already receives. It opens no connection. Hand it the
 * whole book whenever that changes, and it sorts, groups and adds up like `createOrderBook`.
 *
 * It cannot notice what you do not tell it. Call `clear` when your connection breaks, and drop
 * messages that arrive late. If your feed sends single changes, describe it with `defineAdapter`
 * instead, and the book finds out when one is missing.
 * @example
 * const book = createManualBook();
 * book.subscribe(() => console.log(book.getView({ levels: 5, grouping: "0.5" })));
 * book.replace({ bids: [["99", "2"]], asks: [["101", "1"]] });
 * // When the connection breaks:
 * book.clear();
 */
export function createManualBook(): ManualBook {
  const unfilled = new Book();
  let book: Book | undefined;
  let changes = 0;
  const subscriptions = new Set<{ readonly listener: () => void }>();

  function show(next: Book | undefined) {
    book = next;
    const change = ++changes;
    for (const subscription of [...subscriptions]) {
      // A listener has changed the book, and everybody has heard of that already.
      if (change !== changes) return;
      if (!subscriptions.has(subscription)) continue;
      try {
        subscription.listener();
      } catch (error) {
        // Later, because a console can throw as well, and some do in tests.
        queueMicrotask(() => console.error(error));
      }
    }
  }
  function clear() {
    if (book) show(undefined);
  }

  return {
    replace(prices) {
      // A new one each time, so that nobody ever sees half of the prices.
      const next = new Book();
      try {
        const bids = levelsOf(prices.bids);
        const asks = levelsOf(prices.asks);
        next.apply({ kind: "snapshot", seq: 0, ts: 0, bids, asks });
      } catch (cause) {
        clear();
        if (cause instanceof BookError && cause.code === "invalid") throw cause;
        const message = "Expected bids and asks, each a list of [price, size]";
        throw new BookError("invalid", message, { cause });
      }
      show(next);
    },
    clear,
    getView(options) {
      const view = (book ?? unfilled).view(options);
      return book ? view : null;
    },
    subscribe(listener) {
      const subscription = { listener };
      subscriptions.add(subscription);
      return () => {
        subscriptions.delete(subscription);
      };
    },
  };
}
