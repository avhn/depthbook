import type { OrderBookOptions } from "depthbook";
import { binance } from "depthbook/binance";
import { bybit } from "depthbook/bybit";
import { coinbase } from "depthbook/coinbase";
import { okx } from "depthbook/okx";
import { createDemoMarket } from "depthbook/testing";

function market<S extends string, O extends object>(
  options: OrderBookOptions<S, O>,
  name = options.adapter.name,
) {
  // Limit list refreshes, not incoming frames.
  return { name, options: { ...options, intervalMs: 100 } };
}

export const markets = [
  market(createDemoMarket().options, "Mock"),
  market({ adapter: binance, symbol: "BTCUSDT" }),
  market({ adapter: okx, symbol: "BTC-USDT" }),
  market({ adapter: coinbase, symbol: "BTC-USD" }),
  market({ adapter: bybit, symbol: "BTCUSDT" }),
];
