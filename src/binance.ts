import { defineAdapter } from "./index.js";
import { integer, invalid, levels, object, parse } from "./wire.js";

/** Uppercase spot pair with no separator, for common quote assets.
 * @example const symbol: BinanceSymbol = 'ETHUSDT';
 */
export type BinanceSymbol =
  `${Uppercase<string>}${"USDT" | "USDC" | "BTC" | "ETH" | "BNB" | "EUR" | "FDUSD" | "TRY"}`;
/** REST depth and diff interval, in milliseconds.
 * @example const options: BinanceOptions = {limit:1000,speed:100};
 */
export interface BinanceOptions {
  readonly limit?: 5 | 10 | 20 | 50 | 100 | 500 | 1000 | 5000;
  readonly speed?: 100 | 1000;
}
/** Public spot diff stream plus REST snapshot, with inclusive bridge and strict continuation.
 * @example createOrderBook({adapter:binance,symbol:'BTCUSDT'});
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
  connect(symbol, { speed = 100, limit = 1000 } = {}) {
    if (!/^[A-Z0-9]+$/.test(symbol)) invalid("Invalid Binance symbol");
    return {
      url: `wss://data-stream.binance.vision/ws/${symbol.toLowerCase()}@depth${speed === 100 ? "@100ms" : ""}`,
      snapshot: {
        url: `https://data-api.binance.vision/api/v3/depth?symbol=${symbol}&limit=${limit}`,
        parse(value) {
          const json = object(value);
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
