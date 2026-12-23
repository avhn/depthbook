import { useState } from "react";
import type { OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { OrderBookLadder, useOrderBook } from "depthbook/react";

const markets: OrderBookOptions[] = [
  { adapter: binance, symbol: "BTCUSDT" },
  { adapter: coinbase, symbol: "BTC-USD" },
  { adapter: kraken, symbol: "BTC/USD", adapterOptions: { depth: 25 } },
];

export function Switcher() {
  const [market, setMarket] = useState(markets[0]!);
  const view = useOrderBook(market, { levels: 15 });
  return (
    <>
      {markets.map((option) => (
        <button
          key={option.adapter.name}
          type="button"
          aria-pressed={option === market}
          onClick={() => setMarket(option)}
        >
          {option.adapter.name}
        </button>
      ))}
      <OrderBookLadder view={view} />
    </>
  );
}
