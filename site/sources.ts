import type { Adapter, Frame, OrderBook } from "depthbook";
import { binance } from "depthbook/binance";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { okx } from "depthbook/okx";

/** An exchange to choose from. */
export interface Source {
  readonly adapter: Adapter;
  /** A few markets in the exchange's own spelling. */
  readonly symbols: readonly string[];
  /** Ends the sentence that counts the updates of a live book. */
  readonly verdict: string;
}

export const noneMissing = ", none missing.";

let victim: OrderBook | undefined;

/** Lose the next update that changes one of the ten best levels, the only ones that Kraken's
 * checksum covers. */
export function loseUpdate(book: OrderBook) {
  victim = book;
}

function isNearTop(book: OrderBook, frame: Frame) {
  const { bids, asks } = book.getView({ levels: 10 });
  const lowest = Number(bids.at(-1)?.price);
  const highest = Number(asks.at(-1)?.price);
  // The book can be checking itself against a second connection. That one starts with a snapshot.
  if (frame.kind === "snapshot") return false;
  return (
    frame.bids.some(([price]) => Number(price) >= lowest) ||
    frame.asks.some(([price]) => Number(price) <= highest)
  );
}

/** The adapter as it is, except that the page can make it lose an update. */
function lossy(adapter: Adapter): Adapter {
  return {
    ...adapter,
    connect(symbol, options) {
      const feed = adapter.connect(symbol, options);
      // A second reader finds out what a message changes, because the first must not see the one
      // that gets lost. Kraken's adapter counts what it sees.
      const scout = adapter.connect(symbol, options);
      return {
        ...feed,
        parse(text) {
          const frames = scout.parse(text);
          const book = victim;
          if (
            !book ||
            typeof frames === "string" ||
            !frames.some((frame) => isNearTop(book, frame))
          ) {
            return feed.parse(text);
          }
          victim = undefined;
          return [];
        },
      };
    },
  };
}

function source(adapter: Adapter, separator: string, quote: string, verdict = noneMissing) {
  const symbols = ["BTC", "ETH", "SOL"].map((asset) => `${asset}${separator}${quote}`);
  return { adapter: lossy(adapter), symbols, verdict };
}

export const sources: readonly Source[] = [
  source(binance, "", "USDT"),
  source(okx, "-", "USDT"),
  source(coinbase, "-", "USD"),
  source(kraken, "/", "USD", ", and the ten best levels match Kraken's checksum."),
  source(
    bybit,
    "",
    "USDT",
    ". Bybit's numbers may skip, so a lost update only shows when it leaves a level too many.",
  ),
];
