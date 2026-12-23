import type { OrderBookOptions, OrderBookView } from "depthbook";
import { kraken } from "depthbook/kraken";
import { okx } from "depthbook/okx";
import { useOrderBook } from "depthbook/react";

const markets: OrderBookOptions[] = [
  { adapter: kraken, symbol: "BTC/USD", adapterOptions: { depth: 10 } },
  { adapter: kraken, symbol: "ETH/USD", adapterOptions: { depth: 10 } },
  { adapter: okx, symbol: "SOL-USDT" },
];

const midpoint = (view: OrderBookView) => view.mid?.toFixed(2);

function Ticker({ market }: { market: OrderBookOptions }) {
  const price = useOrderBook(market, {}, midpoint);
  return (
    <li>
      {market.symbol} {price ?? "No price"}
    </li>
  );
}

export function Tickers() {
  return (
    <ul>
      {markets.map((market) => (
        <Ticker key={`${market.adapter.name} ${market.symbol}`} market={market} />
      ))}
    </ul>
  );
}
