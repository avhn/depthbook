import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, levels, object, parse, refused, string } from "./wire.js";

/** Uppercase spot pair with a hyphen. One that does not exist fails as `rejected`. Swaps and other
 * derivatives may connect, but they are not supported, and their sizes are in contracts.
 * @example
 * const symbol: OkxSymbol = "BTC-USDT";
 */
export type OkxSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
// What OKX sent until 2026-06-23: a signed CRC32 over the best 25 bids and asks in turn. It only
// helps with old recordings, because live messages now carry a fixed zero.
function checksum(bids: readonly Level[], asks: readonly Level[]): number {
  const fields: string[] = [];
  for (let index = 0; index < 25; index++) {
    const bid = bids[index];
    const ask = asks[index];
    if (bid) fields.push(...bid);
    if (ask) fields.push(...ask);
  }
  let crc = -1;
  for (const char of fields.join(":")) {
    crc ^= char.charCodeAt(0);
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
    }
  }
  return ~crc;
}

function parseFrame(row: unknown, kind: "snapshot" | "delta") {
  const item = object(row);
  const prevSeq = integer(item.prevSeqId);
  if (kind === "snapshot" && prevSeq !== -1) invalid();
  // Since 2026-06-23 OKX publishes a fixed zero, not a valid integrity signal.
  const checksum = item.checksum === undefined ? 0 : integer(item.checksum);
  const timestamp = string(item.ts);
  if (!/^\d+$/.test(timestamp)) invalid("Invalid millisecond timestamp");
  return {
    kind,
    seq: integer(item.seqId),
    prevSeq,
    ts: integer(Number(timestamp)),
    bids: levels(item.bids),
    asks: levels(item.asks),
    ...(checksum ? { checksum } : {}),
  };
}

/** OKX `books` channel, 400 levels per side. Every update names the one before it, even when
 * OKX restarts its numbering.
 * @example
 * const book = createOrderBook({ adapter: okx, symbol: "ETH-USDT" });
 */
export const okx = defineAdapter<OkxSymbol>({
  name: "OKX",
  checksum,
  sequence(previous, delta) {
    // Maintenance can lower the sequence. The predecessor link is authoritative.
    if (delta.prevSeq !== previous) return "gap";
    if (delta.seq === previous && (delta.bids.length || delta.asks.length)) return "gap";
    return "apply";
  },
  connect(symbol) {
    const subscription = { channel: "books", instId: symbol };
    return {
      url: "wss://ws.okx.com/ws/v5/public",
      subscribe: [JSON.stringify({ op: "subscribe", args: [subscription] })],
      ping: "ping",
      depth: 400,
      parse(text) {
        if (text === "pong") return [];
        const message = parse(text);
        if (message.event === "subscribe") return [];
        // 64008 comes a minute before OKX restarts this server. Other notices are news.
        if (message.event === "notice") return message.code === "64008" ? "closing" : [];
        if (message.event === "error") {
          // 60018 means that the instrument does not exist.
          refused(`${String(message.code)} ${String(message.msg)}`, /^60018 /);
        }
        const target = object(message.arg);
        if (target.channel !== subscription.channel || target.instId !== symbol) invalid();
        if (message.action !== "snapshot" && message.action !== "update") invalid();
        const kind = message.action === "snapshot" ? "snapshot" : "delta";
        const data = array(message.data);
        // Even a message that changes nothing has a number.
        if (!data.length) invalid();
        return data.map((row) => parseFrame(row, kind));
      },
    };
  },
});
