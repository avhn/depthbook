import { defineAdapter, type Level } from "./index.js";
import { array, integer, invalid, object, parse, rfc3339, string } from "./wire.js";

/** Coinbase Advanced Trade product ID.
 * @example const symbol: CoinbaseSymbol = 'BTC-USD';
 */
export type CoinbaseSymbol = `${Uppercase<string>}-${Uppercase<string>}`;

function appendUpdates(updates: unknown, bids: Level[], asks: Level[]) {
  for (const item of array(updates)) {
    const level = object(item);
    if (level.side !== "bid" && level.side !== "offer") invalid();
    const side = level.side === "bid" ? bids : asks;
    side.push([string(level.price_level), string(level.new_quantity)]);
  }
}

/** Public Advanced Trade level2. Connection sequence includes subscription and heartbeat frames.
 * @example createOrderBook({adapter:coinbase,symbol:'BTC-USD'});
 */
export const coinbase = defineAdapter<CoinbaseSymbol>({
  name: "Coinbase",
  sequence: (previous, delta) => (delta.seq === previous + 1 ? "apply" : "gap"),
  connect(symbol) {
    let hasSnapshot = false;
    return {
      url: "wss://advanced-trade-ws.coinbase.com",
      subscribe: ["level2", "heartbeats"].map((channel) =>
        JSON.stringify({ type: "subscribe", channel, product_ids: [symbol] }),
      ),
      parse(text) {
        const message = parse(text);
        if (message.type === "error") invalid(String(message.message));
        const seq = integer(message.sequence_num);
        const ts = rfc3339(message.timestamp);
        const bids: Level[] = [];
        const asks: Level[] = [];
        // After the snapshot, skipping control messages would create false sequence gaps.
        if (message.channel === "subscriptions" || message.channel === "heartbeats") {
          return hasSnapshot ? [{ kind: "delta", seq, ts, bids, asks }] : [];
        }
        if (message.channel !== "l2_data") invalid();

        let snapshot = false;
        const events = array(message.events);
        if (!events.length) invalid();
        for (const row of events) {
          const event = object(row);
          if (event.product_id !== symbol) invalid();
          if (event.type !== "snapshot" && event.type !== "update") invalid();
          if (event.type === "snapshot") {
            if (row !== events[0]) invalid();
            snapshot = true;
          }
          appendUpdates(event.updates, bids, asks);
        }
        if (snapshot) hasSnapshot = true;
        return [{ kind: snapshot ? "snapshot" : "delta", seq, ts, bids, asks }];
      },
    };
  },
});
