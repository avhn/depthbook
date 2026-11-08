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
    return (first ? firstSeq <= previous + 1 : firstSeq === previous + 1) && previous + 1 <= seq
      ? "apply"
      : "gap";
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
        const m = parse(text);
        if (m.e !== "depthUpdate" || m.s !== symbol) invalid();
        const firstSeq = integer(m.U),
          seq = integer(m.u);
        if (firstSeq < 0 || firstSeq > seq) invalid();
        return [
          { kind: "delta", firstSeq, seq, ts: integer(m.E), bids: levels(m.b), asks: levels(m.a) },
        ];
      },
    };
  },
});
