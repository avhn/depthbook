import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, object, refused, reject, rfc3339, string } from "./wire.js";

/** Uppercase spot pair with a slash. Bitcoin is BTC here, not XBT. A pair that does not exist
 * fails as `rejected`.
 * @example
 * const symbol: KrakenSymbol = "BTC/USD";
 */
export type KrakenSymbol = `${Uppercase<string>}/${Uppercase<string>}`;
/** How much of the book to follow.
 * @example
 * const options: KrakenOptions = { depth: 500 };
 */
export interface KrakenOptions {
  /** Levels per side, 100 by default. */
  readonly depth?: 10 | 25 | 100 | 500 | 1000 | undefined;
}
/** Kraken's checksum: an unsigned CRC32 over the best 10 asks and then the best 10 bids. Pass
 * prices and sizes exactly as Kraken wrote them, because trailing zeros count.
 * @example
 * const checksum = krakenChecksum([["45283.5", "0.10000000"]], [["45285.2", "0.00100000"]]);
 */
export function krakenChecksum(bids: readonly Level[], asks: readonly Level[]): number {
  const digits = (value: string) => value.replace(".", "").replace(/^0+/, "");
  let input = "";
  for (const side of [asks, bids]) {
    for (const [price, size] of side.slice(0, 10)) {
      input += digits(price) + digits(size);
    }
  }
  let crc = -1;
  for (const char of input) {
    crc ^= char.charCodeAt(0);
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return ~crc >>> 0;
}

// Kraken checksums include trailing zeros that a parsed number cannot recover.
function preserveDecimal(key: string, value: unknown, context?: { source?: string }) {
  if (key !== "price" && key !== "qty") return value;
  if (typeof value !== "number") invalid(`Expected a number for "${key}"`);
  if (!context?.source) {
    reject("Checksums need a runtime whose JSON.parse passes source text to its reviver");
  }
  const raw = context.source;
  if (raw.length > 100 || !/^\d+(?:\.\d+)?$/.test(raw) || (key === "price" && !value)) invalid();
  return raw;
}

function parse(text: string) {
  try {
    return object(JSON.parse(text, preserveDecimal));
  } catch (error) {
    if (error instanceof SyntaxError) invalid("Expected a JSON object");
    throw error;
  }
}

function levels(value: unknown): Level[] {
  return array(value).map((row) => {
    const level = object(row);
    return [string(level.price), string(level.qty)];
  });
}

// feedDepth is adapter-wide. For smaller subscriptions Kraken sends no deletes for
// displaced prices. Emit them only after processing the entire batch in wire order.
function trim(prices: Map<number, string>, rows: Level[], depth: number, direction: 1 | -1) {
  for (const [price, size] of rows) {
    if (Number(size)) prices.set(Number(price), price);
    else prices.delete(Number(price));
  }
  if (prices.size <= depth) return;
  const ordered = [...prices.keys()].sort((left, right) => (left - right) * direction);
  for (const key of ordered.slice(depth)) {
    rows.push([prices.get(key)!, "0"]);
    prices.delete(key);
  }
}

/** Kraken spot v2 `book` channel. Every message carries a checksum over the ten best levels,
 * and the book has to match it. Kraken sends no sequence, so `seq` counts the book messages of
 * the connection. A replay needs the original JSON text, because the zeros in it count.
 * @example
 * const book = createOrderBook({
 *   adapter: kraken,
 *   symbol: "ETH/USD",
 *   adapterOptions: { depth: 25 },
 * });
 */
export const kraken = defineAdapter<KrakenSymbol, KrakenOptions>({
  name: "Kraken",
  feedDepth: 1000,
  checksum: krakenChecksum,
  sequence: (previous, delta) => (delta.seq === previous + 1 ? "apply" : "gap"),
  connect(symbol, { depth = 100 } = {}) {
    if (!/^[A-Z0-9]+\/[A-Z0-9]+$/.test(symbol)) reject("Expected a symbol such as BTC/USD");
    if (![10, 25, 100, 500, 1000].includes(depth)) {
      reject(`Depth must be 10, 25, 100, 500 or 1000, got ${String(depth)}`);
    }
    const params = { channel: "book", symbol: [symbol], depth, snapshot: true };
    const bidPrices = new Map<number, string>();
    const askPrices = new Map<number, string>();
    let localSequence = 0;
    return {
      url: "wss://ws.kraken.com/v2",
      subscribe: [JSON.stringify({ method: "subscribe", params })],
      parse(text) {
        const message = parse(text);
        if (message.success === false) refused(message.error, /^Currency pair not supported/);
        if (message.channel === "heartbeat" || message.channel === "status") return [];
        if (message.method === "subscribe" && message.success === true) return [];
        if (message.channel !== "book") invalid();
        if (message.type !== "snapshot" && message.type !== "update") invalid();

        const data = array(message.data);
        const item = object(data[0]);
        if (data.length !== 1 || item.symbol !== symbol) invalid();
        const ts = rfc3339(item.timestamp);
        const checksum = integer(item.checksum);
        if (checksum < 0 || checksum > 0xffffffff) invalid("Invalid Kraken checksum");
        const bids = levels(item.bids);
        const asks = levels(item.asks);
        if (message.type === "snapshot") {
          if (bids.length > depth || asks.length > depth) invalid();
          bidPrices.clear();
          askPrices.clear();
        }
        trim(bidPrices, bids, depth, -1);
        trim(askPrices, asks, depth, 1);
        return [
          {
            kind: message.type === "snapshot" ? "snapshot" : "delta",
            seq: ++localSequence,
            ts,
            bids,
            asks,
            checksum,
          },
        ];
      },
    };
  },
});
