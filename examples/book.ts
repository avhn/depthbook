import { createOrderBook } from "depthbook";
import { okx } from "depthbook/okx";

const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT" });
book.on("error", (error) => console.warn(error.message));
book.subscribe(() => {
  if (book.getSnapshot().status.state !== "live") return;
  const { bids, asks } = book.getView({ levels: 20, grouping: "0.5" });
  console.log(bids[0]?.price, asks[0]?.price);
});
book.start();
