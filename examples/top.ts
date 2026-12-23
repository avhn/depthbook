import { readOrderBook } from "depthbook";
import { kraken } from "depthbook/kraken";

const { bids, asks } = await readOrderBook({ adapter: kraken, symbol: "BTC/USD" });
console.log(bids[0]?.price, asks[0]?.price);
