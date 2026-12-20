# Changelog

## 0.1.0

- Headless TypeScript order book with per-feed continuity checks, automatic recovery, readonly projections and coalesced notifications.
- Public adapters for Binance spot, OKX books, Coinbase Advanced Trade, Kraken v2 and Bybit v5 spot. Kraken verifies live top-10 CRC32 values. OKX live checksum zero is unavailable; signed CRC32 remains supported for older nonzero captures.
- React hooks, virtualized ladder tables, depth canvas, status badge and optional CSS.
- Mock and replay transports, captured public fixtures, generated convergence checks, runnable examples and an interactive showcase.
- A standalone [Expo example](https://github.com/avhn/depthbook/tree/main/examples/expo) with an offline mock, native depth lists and public Binance, OKX, Coinbase and Bybit feeds.
- A **Stress** mode in the demo's mock feed: up to 2,000 updates/s with frame coalescing on or off, comparing applied updates, React commits, render p95 and estimated dropped frames.
- `createMockFeed` delivers high-rate updates individually in bounded bursts.
- Release automation that publishes new versions with npm provenance and creates GitHub Releases from this changelog.
