import { defineAdapter } from "./index.js";
import { array, integer, invalid, levels, object, parse, refused, reject } from "./wire.js";

/** Uppercase spot pair with no separator. A pair that does not exist fails as `rejected`, but
 * not in a browser: Binance does not let web pages read that answer, so there it fails as
 * `transport` and is retried.
 * @example
 * const symbol: BinanceSymbol = "ETHUSDT";
 * const typed = "ethusdt".toUpperCase() as BinanceSymbol;
 */
// The second form is no extra pair. It keeps `${asset}USDT` from widening to string.
export type BinanceSymbol = Uppercase<string> | `${Uppercase<string>}USDT`;
/** Depth of every snapshot and pace of the updates.
 * @example
 * const options: BinanceOptions = { limit: 5000, updateMs: 1000 };
 */
export interface BinanceOptions {
  /** Levels per side in the snapshot, 1000 by default. The book ends where the snapshot does,
   * and gets another one when half of the levels are used up. A larger limit reaches further and
   * costs more: Binance documents a weight of 50 for 1000 levels, 250 for 5000 and 500 for 7500,
   * and allows an address 6000 per minute. */
  readonly limit?: 1000 | 5000 | 7500 | undefined;
  /** Milliseconds between updates, 100 by default. */
  readonly updateMs?: 100 | 1000 | undefined;
  /** @deprecated Use `updateMs`. Goes in 1.0.0. */
  readonly speed?: 100 | 1000 | undefined;
}
/** Binance spot, as a REST snapshot plus a stream of changes. The first change has to reach
 * the snapshot, and every later one has to start exactly one after the previous one ended.
 * @example
 * const book = createOrderBook({ adapter: binance, symbol: "BTCUSDT" });
 */
export const binance = defineAdapter<BinanceSymbol, BinanceOptions>({
  name: "Binance",
  sequence(previous, { firstSeq, seq }, first) {
    if (first && seq <= previous) return "drop";
    if (firstSeq === undefined || firstSeq > seq) return "gap";
    // Only the first uncovered range may overlap the REST snapshot.
    const next = previous + 1;
    const validStart = first ? firstSeq <= next : firstSeq === next;
    return validStart && next <= seq ? "apply" : "gap";
  },
  connect(symbol, { speed, updateMs = speed, limit = 1000 } = {}) {
    // A few pairs have Chinese names, so letters without an uppercase form are fine too.
    if (!/^[\p{Lu}\p{Lo}\p{N}]+$/u.test(symbol)) reject("Expected a symbol such as BTCUSDT");
    const pair = symbol.toLowerCase();
    const channel = `@depth${updateMs === 1000 ? "" : "@100ms"}`;
    // Binance takes a larger limit and answers with 7500 levels.
    const depth = Math.min(limit, 7500);
    return {
      url: `wss://data-stream.binance.vision/ws/${encodeURIComponent(pair)}${channel}`,
      // A quiet pair sends nothing at all. This question is always answered.
      ping: '{"method":"LIST_SUBSCRIPTIONS","id":1}',
      lifetimeMs: 24 * 60 * 60 * 1000,
      snapshot: {
        limit: depth,
        url: `https://data-api.binance.vision/api/v3/depth?symbol=${encodeURIComponent(symbol)}&limit=${depth}`,
        parse(value) {
          const json = object(value);
          // An error. The codes from -1100 to -1199 blame the request, so it would fail again.
          // The limit behind -1003 is counted per minute.
          if ("code" in json) {
            const wait = json.code === -1003 ? 60000 : 0;
            refused(`${String(json.code)} ${String(json.msg)}`, /^-11\d\d /, wait);
          }
          return {
            kind: "snapshot",
            seq: integer(json.lastUpdateId),
            ts: Date.now(),
            bids: levels(json.bids),
            asks: levels(json.asks),
          };
        },
      },
      parse(text) {
        const message = parse(text);
        if (message.id === 1) {
          if (array(message.result).includes(pair + channel)) return "confirmed";
          refused("The subscription is gone");
        }
        if (message.e === "serverShutdown") return "closing";
        if (message.e !== "depthUpdate" || message.s !== symbol) invalid();
        const firstSeq = integer(message.U);
        const seq = integer(message.u);
        if (firstSeq < 0 || firstSeq > seq) invalid();
        return [
          {
            kind: "delta",
            firstSeq,
            seq,
            ts: integer(message.E),
            bids: levels(message.b),
            asks: levels(message.a),
          },
        ];
      },
    };
  },
});
