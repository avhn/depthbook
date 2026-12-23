import { positive } from "./book.js";
import { createOrderBook } from "./connection.js";
import { deadlines, defaults } from "./time.js";
import {
  BookError,
  type Cancel,
  type OrderBookOptions,
  type OrderBookView,
  type ViewOptions,
} from "./types.js";

/** What to read, and how long to try.
 * @example
 * const options: ReadOptions = { levels: 5, timeoutMs: 3000 };
 */
export interface ReadOptions extends ViewOptions {
  /** Give up after this many milliseconds, 10000 by default. Binance can take a few seconds. */
  readonly timeoutMs?: number | undefined;
  /** Give up when this is aborted. The promise then rejects with its reason, like `fetch`. */
  readonly signal?: AbortSignal | undefined;
}
/** What to follow, and for how long.
 * @example
 * const options: StreamOptions = { levels: 1, signal: AbortSignal.timeout(60_000) };
 */
export interface StreamOptions extends ViewOptions {
  /** End the loop when this is aborted. The loop then throws the signal's reason. */
  readonly signal?: AbortSignal | undefined;
}
/** The prices of a live book, and the time they belong to.
 * @example
 * const { mid, ts } = await readOrderBook({ adapter: okx, symbol: "BTC-USDT" });
 * console.log(new Date(ts).toISOString(), mid);
 */
export interface OrderBookReading extends OrderBookView {
  /** Exchange time of the last message in Unix milliseconds. Binance sends none with a snapshot,
   * so the first reading can have the time of arrival instead. */
  readonly ts: number;
}
/** One turn of a loop over `streamOrderBook`: prices, or the reason why there are none.
 * @example
 * function print({ error, bids }: StreamedOrderBook) {
 *   console.log(error ? error.message : bids[0]?.price);
 * }
 */
export type StreamedOrderBook =
  | (OrderBookReading & { readonly error: null })
  | (OrderBookView & { readonly ts: null; readonly error: BookError });

/** Read the order book of a market once. It connects, waits until the book is live and
 * disconnects. An attempt that fails is repeated until the time is up. Then the promise
 * rejects with a `BookError` that has the code `timeout` and the last failure, if there was one,
 * as its `cause`. If the exchange does not know the symbol, it rejects at once, with the code
 * `rejected`. A market without orders is live too, and then both sides are empty.
 *
 * A Node.js script ends when the exchange has confirmed the end of the connection. Binance can
 * take ten seconds for that, so call `process.exit()` if you cannot wait.
 *
 * Every call opens a connection of its own. To read the same market again and again, keep a book
 * from `createOrderBook`, or loop over `streamOrderBook`.
 * @example
 * const market = { adapter: binance, symbol: "BTCUSDT" } as const;
 * const { bids, asks } = await readOrderBook(market, { levels: 1 });
 * console.log(bids[0]?.price, asks[0]?.price);
 */
export async function readOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
  { timeoutMs = 10000, signal, ...view }: ReadOptions = {},
): Promise<OrderBookReading> {
  const { adapter, symbol, scheduler = defaults } = options;
  const market = `${adapter.name} ${symbol}: `;
  positive(timeoutMs, "timeoutMs");
  const book = createOrderBook(options);
  // Refuse a wrong view before anything is connected.
  book.getView(view);
  signal?.throwIfAborted();
  let cancel: Cancel | undefined;
  let abort = () => {};
  try {
    return await new Promise((resolve, reject) => {
      let failure: BookError | undefined;
      abort = () => reject(signal!.reason as Error);
      signal?.addEventListener("abort", abort);
      const expire = () => {
        const reason = failure ? `. ${failure.message.replace(market, "")}` : "";
        reject(
          new BookError("timeout", `${market}No prices in ${timeoutMs} ms${reason}`, {
            ...(failure && { cause: failure }),
            retryAfterMs: failure?.retryAfterMs,
          }),
        );
      };
      deadlines.add(expire);
      cancel = scheduler.after(timeoutMs, expire);
      book.on("error", (error) => {
        failure = error;
        if (error.code === "rejected") reject(error);
      });
      book.on("status", ({ state }) => {
        if (state === "live") resolve({ ...book.getView(view), ts: book.getSnapshot().ts! });
      });
      book.start();
    });
  } finally {
    cancel?.();
    signal?.removeEventListener("abort", abort);
    book.close();
  }
}

/** Follow the order book of a market in a `for await` loop. It connects when the loop begins and
 * disconnects when the loop ends, for whatever reason.
 *
 * Every turn gets the newest state. What changes while the loop is busy is combined into the
 * next turn, so nothing piles up. A loop that waits is woken for new prices every 16 ms at most,
 * or every `intervalMs`, and for a failure at once. That turn has no prices, and its `error` says
 * why. The loop goes on with the next frame after the book is back, or after `intervalMs` in a
 * hidden tab, which draws no frames. Of all failures, only `rejected` is thrown. To hear about
 * every failure, even one that is over before the loop asks again, use the `error` event of
 * `createOrderBook`.
 * @example
 * const market = { adapter: kraken, symbol: "BTC/USD", intervalMs: 1000 } as const;
 * for await (const { error, bids, asks } of streamOrderBook(market, { levels: 1 })) {
 *   if (error) console.warn(error.message);
 *   else console.log(bids[0]?.price, asks[0]?.price);
 * }
 */
export function streamOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
  { signal, ...view }: StreamOptions = {},
): AsyncIterable<StreamedOrderBook> {
  // A hidden tab draws no frames, but its timers go on.
  const { intervalMs = 16 } = options;
  const create = () => createOrderBook({ ...options, intervalMs });
  // Refuse wrong options here and not when the loop begins.
  create().getView(view);

  function follow(): AsyncIterator<StreamedOrderBook, void> {
    const book = create();
    let failure: BookError | undefined;
    let seen = -1;
    let isNew = false;
    let isOver = false;
    let wake = () => {};

    function look() {
      isNew = true;
      wake();
    }
    function stop() {
      if (isOver) return;
      isOver = true;
      signal?.removeEventListener("abort", stop);
      book.off("update", look);
      book.close();
      wake();
    }

    async function* turns(): AsyncGenerator<StreamedOrderBook, void> {
      signal?.throwIfAborted();
      signal?.addEventListener("abort", stop);
      // The failure itself wakes the loop, because it must not wait for the interval.
      book.on("error", (error) => {
        failure = error;
        look();
      });
      book.subscribe(look);
      try {
        book.start();
        for (;;) {
          if (!isNew && !isOver) await new Promise<void>((resolve) => (wake = resolve));
          signal?.throwIfAborted();
          if (isOver) return;
          isNew = false;
          const { status, version, ts } = book.getSnapshot();
          const error = failure;
          failure = undefined;
          // A busy loop has seen this already, before the book said that it is there.
          if (version === seen) continue;
          seen = version;
          if (status.state === "live") {
            yield { ...book.getView(view), ts: ts!, error: null };
          } else if (error?.code === "rejected") {
            throw error;
          } else if (error) {
            yield { ...book.getView(view), ts: null, error };
          }
        }
      } finally {
        stop();
      }
    }

    const iterator = turns();
    return {
      next: () => iterator.next(),
      // A generator that waits cannot be ended, so end the wait first.
      return() {
        stop();
        return iterator.return();
      },
    };
  }
  return { [Symbol.asyncIterator]: follow };
}
