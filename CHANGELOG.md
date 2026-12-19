# Changelog

## Unreleased

- Added a standalone [Expo example](examples/expo/README.md) with an offline mock, native depth lists and public Binance, OKX, Coinbase and Bybit feeds.
- Added **Stress** mode to the demo's mock feed. Target up to 2,000 updates/s and toggle frame coalescing to compare applied updates, React commits, render p95 and estimated dropped frames.
- Updated `createMockFeed` to deliver high-rate updates individually in bounded bursts without changing its public API.
- Added package badges and a linked market-depth screenshot to the README, plus a social preview for the demo.
- Updated the release workflow to skip versions already on npm and create missing GitHub Releases from the matching changelog section.

## 0.1.0

- Headless TypeScript order book with per-feed continuity checks, automatic recovery, readonly projections and coalesced notifications.
- Public adapters for Binance spot, OKX books, Coinbase Advanced Trade, Kraken v2 and Bybit v5 spot. Kraken verifies live top-10 CRC32 values. OKX live checksum zero is unavailable; signed CRC32 remains supported for older nonzero captures.
- React hooks, virtualized ladder tables, depth canvas, status badge and optional CSS.
- Mock and replay transports, captured public fixtures, generated convergence checks, runnable examples and an interactive showcase.
