import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, object, string } from "./wire.js";

/** Kraken v2 spot pair, with BTC rather than XBT.
 * @example const symbol: KrakenSymbol = 'BTC/USD';
 */
export type KrakenSymbol = `${Uppercase<string>}/${Uppercase<string>}`;
/** Number of price levels per side. Defaults to 10.
 * @example const options: KrakenOptions = {depth:100};
 */
export interface KrakenOptions {
  readonly depth?: 10 | 25 | 100 | 500 | 1000;
}
/** Unsigned IEEE CRC32 over the best 10 raw asks, then bids. Preserve trailing zeros.
 * @example krakenChecksum([["45283.5","0.10000000"]],[["45285.2","0.00100000"]]);
 */
export function krakenChecksum(bids: readonly Level[], asks: readonly Level[]): number {
  const digits = (value: string) => value.replace(".", "").replace(/^0+/, "");
  let input = "";
  for (const side of [asks, bids])
    for (const [price, size] of side.slice(0, 10)) input += digits(price) + digits(size);
  let crc = -1;
  for (const char of input) {
    crc ^= char.charCodeAt(0);
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc >>> 0;
}

// Use the original JSON number tokens, not a rounded float or REST order precision.
function parse(text: string) {
  try {
    return object(
      JSON.parse(text, (key: string, value: unknown, context?: { source?: string }) => {
        if (key !== "price" && key !== "qty") return value;
        if (typeof value !== "number") invalid("Expected a Kraken number token");
        if (!context?.source) invalid("Kraken requires JSON.parse reviver source support");
        const raw = context.source;
        if (raw.length > 100 || !/^\d+(?:\.\d+)?$/.test(raw) || (key === "price" && !value))
          invalid();
        return raw;
      }),
    );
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
  const ordered = [...prices.keys()].sort((a, b) => (a - b) * direction);
  for (const key of ordered.slice(depth)) {
    rows.push([prices.get(key)!, "0"]);
    prices.delete(key);
  }
}

/** Public v2 book. Kraken has no wire sequence: seq counts book messages per connection
 * from 1. Only the top-10 checksum detects divergence, not the local counter. Replay
 * raw JSON text with JSON.parse reviver source support to retain fixed-point precision.
 * @example createOrderBook({adapter:kraken,symbol:'ETH/USD',adapterOptions:{depth:25}});
 */
export const kraken = defineAdapter<KrakenSymbol, KrakenOptions>({
  name: "Kraken",
  feedDepth: 1000,
  checksum: krakenChecksum,
  sequence: (previous, d) => (d.seq === previous + 1 ? "apply" : "gap"),
  connect(symbol, { depth = 10 } = {}) {
    if (!/^[A-Z0-9]+\/[A-Z0-9]+$/.test(symbol)) invalid("Invalid Kraken symbol");
    if (![10, 25, 100, 500, 1000].includes(depth)) invalid("Invalid Kraken depth");
    const params = { channel: "book", symbol: [symbol], depth, snapshot: true };
    const bidPrices = new Map<number, string>(),
      askPrices = new Map<number, string>();
    let seq = 0;
    return {
      url: "wss://ws.kraken.com/v2",
      subscribe: [JSON.stringify({ method: "subscribe", params })],
      parse(text) {
        const m = parse(text);
        if (m.success === false) invalid(String(m.error));
        if (
          m.channel === "heartbeat" ||
          m.channel === "status" ||
          (m.method === "subscribe" && m.success === true)
        )
          return [];
        if (m.channel !== "book" || (m.type !== "snapshot" && m.type !== "update")) invalid();
        const data = array(m.data),
          item = object(data[0]);
        if (data.length !== 1 || item.symbol !== symbol) invalid();
        const timestamp = string(item.timestamp);
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp))
          invalid("Invalid Kraken timestamp");
        const ts = integer(Date.parse(timestamp)),
          checksum = integer(item.checksum);
        if (checksum < 0 || checksum > 0xffffffff) invalid("Invalid Kraken checksum");
        const bids = levels(item.bids),
          asks = levels(item.asks);
        if (m.type === "snapshot") {
          if (bids.length > depth || asks.length > depth) invalid();
          bidPrices.clear();
          askPrices.clear();
        }
        trim(bidPrices, bids, depth, -1);
        trim(askPrices, asks, depth, 1);
        return [
          {
            kind: m.type === "snapshot" ? "snapshot" : "delta",
            seq: ++seq,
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
