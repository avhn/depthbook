import { defineAdapter } from "./index.js";
import { integer, invalid, levels, object, parse, refused, reject } from "./wire.js";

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

/** Bybit spot v5 `orderbook` channel. Update numbers have to grow, but Bybit does not promise
 * that they grow by one. A lost message shows when it leaves a level too many. If it only changed
 * sizes, it goes unnoticed until those change again. A new snapshot replaces the book, for example
 * after Bybit restarts.
 * @example
 * const book = createOrderBook({
 *   adapter: bybit,
 *   symbol: "BTCUSDT",
 *   adapterOptions: { depth: 200 },
 * });
 */
export const bybit = defineAdapter<BybitSymbol, BybitOptions>({
  name: "Bybit",
  sequence(previous, { seq }) {
    if (seq > previous) return "apply";
    return seq === previous ? "drop" : "gap";
  },
  connect(symbol, { depth = 50 } = {}) {
    if (!/^[\p{Lu}\p{Lo}\p{N}]+$/u.test(symbol)) reject("Expected a symbol such as BTCUSDT");
    if (![1, 50, 200, 1000].includes(depth)) {
      reject(`Depth must be 1, 50, 200 or 1000, got ${String(depth)}`);
    }
    const topic = `orderbook.${depth}.${symbol}`;
    return {
      url: "wss://stream.bybit.com/v5/public/spot",
      depth,
      // Bybit says when a level falls out, unlike others.
      surplus: "gap",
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
        // The best prices alone come as a snapshot every time.
        if (data.s !== symbol || (depth === 1 && message.type === "delta")) invalid();
        const seq = unsigned(data.u);
        // After a restart Bybit counts from 1 again and starts with a snapshot.
        if (!seq || (seq === 1 && message.type === "delta")) invalid();
        return [
          {
            kind: message.type,
            seq,
            ts: unsigned(message.ts),
            bids: levels(data.b),
            asks: levels(data.a),
          },
        ];
      },
    };
  },
});
