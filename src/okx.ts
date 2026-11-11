import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, levels, object, parse, string } from "./wire.js";

/** Public OKX instrument identifier.
 * @example const symbol: OkxSymbol = 'BTC-USDT';
 */
export type OkxSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
/** Signed IEEE CRC32 over interleaved top 25 bids and asks, for legacy captures only.
 * @example okxChecksum([["3366.1","7"]],[["3366.8","9"]]);
 */
export function okxChecksum(bids: readonly Level[], asks: readonly Level[]): number {
  const fields: string[] = [];
  for (let i = 0; i < 25; i++) {
    const bid = bids[i],
      ask = asks[i];
    if (bid) fields.push(...bid);
    if (ask) fields.push(...ask);
  }
  let crc = -1;
  for (const char of fields.join(":")) {
    crc ^= char.charCodeAt(0);
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return ~crc;
}
/** OKX books, including empty keepalives and documented sequence resets.
 * @example createOrderBook({adapter:okx,symbol:'ETH-USDT'});
 */
export const okx = defineAdapter<OkxSymbol>({
  name: "OKX",
  feedDepth: 400,
  checksum: okxChecksum,
  sequence(previous, d) {
    if (d.prevSeq !== previous || (d.seq === previous && (d.bids.length || d.asks.length)))
      return "gap";
    return "apply";
  },
  connect(symbol) {
    const arg = { channel: "books", instId: symbol };
    return {
      url: "wss://ws.okx.com/ws/v5/public",
      subscribe: [JSON.stringify({ op: "subscribe", args: [arg] })],
      ping: "ping",
      parse(text) {
        if (text === "pong") return [];
        const m = parse(text);
        if (m.event === "subscribe" || m.event === "notice") return [];
        if (m.event === "error") invalid(String(m.msg));
        const target = object(m.arg);
        if (
          target.channel !== arg.channel ||
          target.instId !== symbol ||
          (m.action !== "snapshot" && m.action !== "update")
        )
          invalid();
        return array(m.data).map((row) => {
          const item = object(row),
            prevSeq = integer(item.prevSeqId);
          if (m.action === "snapshot" && prevSeq !== -1) invalid();
          // Since 2026-06-23 OKX publishes a fixed zero, not a valid integrity signal.
          const checksum = item.checksum === undefined ? 0 : integer(item.checksum);
          const timestamp = string(item.ts);
          if (!/^\d+$/.test(timestamp)) invalid("Invalid millisecond timestamp");
          return {
            kind: m.action === "snapshot" ? "snapshot" : "delta",
            seq: integer(item.seqId),
            prevSeq,
            ts: integer(Number(timestamp)),
            bids: levels(item.bids),
            asks: levels(item.asks),
            ...(checksum ? { checksum } : {}),
          };
        });
      },
    };
  },
});
