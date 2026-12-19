import { createOrderBook, type OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { okx } from "depthbook/okx";
import { createMockFeed } from "depthbook/testing";

function market<S extends string, O extends object>(
  options: OrderBookOptions<S, O>,
  name = options.adapter.name,
) {
  return {
    name,
    symbol: options.symbol,
    // Limit list refreshes, not incoming frames.
    create: () => createOrderBook({ ...options, intervalMs: 100 }),
  };
}

export const markets = [
  market(createMockFeed().options, "Mock"),
  market({ adapter: binance, symbol: "BTCUSDT" }),
  market({ adapter: okx, symbol: "BTC-USDT" }),
  market({ adapter: coinbase, symbol: "BTC-USD" }),
  market({ adapter: bybit, symbol: "BTCUSDT" }),
];
