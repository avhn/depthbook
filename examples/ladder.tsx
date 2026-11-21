import { okx } from "depthbook/okx";
import { OrderBookLadder, useOrderBook } from "depthbook/react";
import "depthbook/react/styles.css";

export function Market() {
  const view = useOrderBook({ adapter: okx, symbol: "BTC-USDT" }, { levels: 25 });
  return <OrderBookLadder view={view} />;
}
