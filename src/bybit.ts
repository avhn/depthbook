import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, object, parse, refused, reject, string } from "./wire.js";

/** Uppercase spot pair with no separator. A pair that does not exist fails as `rejected`.
 * @example
 * const symbol: BybitSymbol = "ETHUSDT";
 */
// The second form is no extra pair. It keeps `${asset}USDT` from widening to string.
export type BybitSymbol = Uppercase<string> | `${Uppercase<string>}USDT`;
/** How much of the book to follow.
 * @example
 * const options: BybitOptions = { depth: 200 };
 */
export interface BybitOptions {
  /** Levels per side, 50 by default. Bybit updates deeper books less often. */
  readonly depth?: 1 | 50 | 200 | 1000 | undefined;
}

function unsigned(value: unknown) {
  const parsed = typeof value === "string" && /^\d+$/.test(value) ? Number(value) : value;
  const result = integer(parsed);
  if (result < 0) invalid();
  return result;
}

function decimal(value: unknown) {
  const raw = string(value);
  if (raw.length > 100 || !/^\d+(?:\.\d+)?$/.test(raw)) invalid("Invalid decimal level");
  return raw;
}

// The engine accepts one initial snapshot. Encode later snapshots as one absolute
// delta, deleting the entire previous side before installing the new rows.
function parseSide(
  value: unknown,
  previous: Map<number, string>,
  snapshot: boolean,
  depth: number,
) {
  const prices = snapshot ? new Map<number, string>() : new Map(previous);
  const rows: Level[] = snapshot ? Array.from(previous.values(), (price) => [price, "0"]) : [];
  for (const row of array(value)) {
    const pair = array(row);
    if (pair.length !== 2) invalid();
    const price = decimal(pair[0]);
    const size = decimal(pair[1]);
    const key = Number(price);
    if (!key) invalid();
    if (Number(size)) prices.set(key, price);
    else prices.delete(key);
    rows.push([price, size]);
  }
  if (prices.size > depth) invalid(`Expected at most ${depth} levels per side`);
  return { prices, rows };
}

/** Bybit spot v5 `orderbook` channel. Update numbers have to grow, but Bybit does not promise
 * that they grow by one, so a lost message can go unnoticed. A new snapshot replaces the book,
 * for example after Bybit restarts.
 * @example
 * const book = createOrderBook({
 *   adapter: bybit,
 *   symbol: "BTCUSDT",
 *   adapterOptions: { depth: 200 },
 * });
 */
export const bybit = defineAdapter<BybitSymbol, BybitOptions>({
  name: "Bybit",
  feedDepth: 1000,
  sequence(previous, { seq, prevSeq }) {
    // A replacement snapshot has no predecessor, even if its ID repeats or falls.
    if (prevSeq === -1 || seq > previous) return "apply";
    return seq === previous ? "drop" : "gap";
  },
  connect(symbol, { depth = 50 } = {}) {
    if (!/^[\p{Lu}\p{Lo}\p{N}]+$/u.test(symbol)) reject("Expected a symbol such as BTCUSDT");
    if (![1, 50, 200, 1000].includes(depth)) {
      reject(`Depth must be 1, 50, 200 or 1000, got ${String(depth)}`);
    }
    const topic = `orderbook.${depth}.${symbol}`;
    let bidPrices = new Map<number, string>();
    let askPrices = new Map<number, string>();
    let previousId = 0;
    return {
      url: "wss://stream.bybit.com/v5/public/spot",
      subscribe: [JSON.stringify({ op: "subscribe", args: [topic] })],
      ping: JSON.stringify({ op: "ping" }),
      parse(text) {
        const message = parse(text);
        if (message.success === false) refused(message.ret_msg, /^Invalid symbol/);
        if (message.success === true && (message.op === "subscribe" || message.op === "ping")) {
          return [];
        }
        if (message.topic !== topic) invalid();
        if (message.type !== "snapshot" && message.type !== "delta") invalid();
        const data = object(message.data);
        const snapshot = message.type === "snapshot";
        if (data.s !== symbol || (depth === 1 && !snapshot)) invalid();
        const seq = unsigned(data.u);
        const ts = unsigned(message.ts);
        if (!seq || (seq === 1 && !snapshot)) invalid();
        unsigned(data.seq); // Cross sequence compares depths, not successive messages.
        if (message.cts !== undefined) unsigned(message.cts);

        const bids = parseSide(data.b, bidPrices, snapshot, depth);
        const asks = parseSide(data.a, askPrices, snapshot, depth);
        const replace = snapshot && previousId !== 0;
        // Duplicates and regressions must not affect the next replacement snapshot.
        if (snapshot || (previousId !== 0 && seq > previousId)) {
          bidPrices = bids.prices;
          askPrices = asks.prices;
          previousId = seq;
        }
        return [
          {
            kind: snapshot && !replace ? "snapshot" : "delta",
            seq,
            ...(replace ? { prevSeq: -1 } : {}),
            ts,
            bids: bids.rows,
            asks: asks.rows,
          },
        ];
      },
    };
  },
});
