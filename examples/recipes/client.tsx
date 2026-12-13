"use client";

import { coinbase, type CoinbaseSymbol } from "depthbook/coinbase";
import { OrderBookLadder, useOrderBook, createLadderFormat } from "depthbook/react";
import "depthbook/react/styles.css";

export default function MarketClient({ symbol }: { symbol: CoinbaseSymbol }) {
  const view = useOrderBook({ adapter: coinbase, symbol }, { levels: 30 });
  const format = createLadderFormat(view, { price: 2, size: 8 });
  return <OrderBookLadder view={view} {...format} />;
}
