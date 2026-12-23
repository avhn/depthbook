import { streamOrderBook } from "depthbook";
import { okx } from "depthbook/okx";

for await (const { error, bids, asks } of streamOrderBook({ adapter: okx, symbol: "BTC-USDT" })) {
  if (error) console.warn(error.message);
  else console.log(bids[0]?.price, asks[0]?.price);
}
