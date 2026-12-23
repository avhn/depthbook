import { defineAdapter, type Level } from "./index.js";
import {
  array,
  integer,
  invalid,
  object,
  parse,
  refused,
  reject,
  rfc3339,
  string,
} from "./wire.js";

/** Uppercase product with a hyphen. One that does not exist fails as `rejected`.
 * @example
 * const symbol: CoinbaseSymbol = "BTC-USD";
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

// Coinbase does not call an unknown product an error. It confirms an empty subscription.
function subscribedToNothing(events: unknown) {
  return array(events ?? []).some((event) => {
    const { subscriptions } = object(event);
    return subscriptions !== undefined && Object.keys(object(subscriptions)).length === 0;
  });
}

/** Coinbase Advanced Trade `level2` channel, with every level of the book. One sequence counts
 * all messages of the connection, including heartbeats and subscription notices.
 * @example
 * const book = createOrderBook({ adapter: coinbase, symbol: "BTC-USD" });
 */
export const coinbase = defineAdapter<CoinbaseSymbol>({
  name: "Coinbase",
  sequence: (previous, delta) => (delta.seq === previous + 1 ? "apply" : "gap"),
  connect(symbol) {
    let hasSnapshot = false;
    // Dollars and USDC share most books, and Coinbase calls such a book BTC-USD in every answer.
    const names: unknown[] = [symbol, symbol.replace(/-USDC$/, "-USD")];
    return {
      url: "wss://advanced-trade-ws.coinbase.com",
      subscribe: ["level2", "heartbeats"].map((channel) =>
        JSON.stringify({ type: "subscribe", channel, product_ids: [symbol] }),
      ),
      parse(text) {
        const message = parse(text);
        if (message.type === "error") refused(message.message);
        const seq = integer(message.sequence_num);
        const ts = rfc3339(message.timestamp);
        const bids: Level[] = [];
        const asks: Level[] = [];
        if (message.channel === "subscriptions" || message.channel === "heartbeats") {
          if (message.channel === "subscriptions" && subscribedToNothing(message.events)) {
            if (hasSnapshot) invalid("Coinbase ended the subscription");
            reject("Unknown product");
          }
          // After the snapshot, skipping control messages would create false sequence gaps.
          return hasSnapshot ? [{ kind: "delta", seq, ts, bids, asks }] : [];
        }
        if (message.channel !== "l2_data") invalid();

        let snapshot = false;
        const events = array(message.events);
        if (!events.length) invalid();
        for (const row of events) {
          const event = object(row);
          if (!names.includes(event.product_id)) invalid();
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
