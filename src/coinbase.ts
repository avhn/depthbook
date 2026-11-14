import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, object, parse, string } from "./wire.js";

/** Coinbase Advanced Trade product ID.
 * @example const symbol: CoinbaseSymbol = 'BTC-USD';
 */
export type CoinbaseSymbol = `${Uppercase<string>}-${Uppercase<string>}`;
/** Public Advanced Trade level2. Connection sequence includes subscription and heartbeat frames.
 * @example createOrderBook({adapter:coinbase,symbol:'BTC-USD'});
 */
export const coinbase = defineAdapter<CoinbaseSymbol>({
  name: "Coinbase",
  sequence: (previous, d) => (d.seq === previous + 1 ? "apply" : "gap"),
  connect(symbol) {
    let ready = false;
    return {
      url: "wss://advanced-trade-ws.coinbase.com",
      subscribe: ["level2", "heartbeats"].map((channel) =>
        JSON.stringify({ type: "subscribe", channel, product_ids: [symbol] }),
      ),
      parse(text) {
        const m = parse(text);
        if (m.type === "error") invalid(String(m.message));
        const timestamp = string(m.timestamp);
        // Date.parse alone accepts bare years and browser-specific local formats.
        if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/.test(timestamp))
          invalid("Invalid Coinbase timestamp");
        const seq = integer(m.sequence_num),
          ts = integer(Date.parse(timestamp));
        const bids: Level[] = [],
          asks: Level[] = [];
        if (m.channel === "subscriptions" || m.channel === "heartbeats")
          return ready ? [{ kind: "delta", seq, ts, bids, asks }] : [];
        if (m.channel !== "l2_data") invalid();
        let snapshot = false;
        const events = array(m.events);
        if (!events.length) invalid();
        for (const row of events) {
          const event = object(row);
          if (event.product_id !== symbol || (event.type !== "snapshot" && event.type !== "update"))
            invalid();
          if (event.type === "snapshot") {
            if (row !== events[0]) invalid();
            snapshot = true;
          }
          for (const item of array(event.updates)) {
            const level = object(item);
            if (level.side !== "bid" && level.side !== "offer") invalid();
            (level.side === "bid" ? bids : asks).push([
              string(level.price_level),
              string(level.new_quantity),
            ]);
          }
        }
        if (snapshot) ready = true;
        return [{ kind: snapshot ? "snapshot" : "delta", seq, ts, bids, asks }];
      },
    };
  },
});
