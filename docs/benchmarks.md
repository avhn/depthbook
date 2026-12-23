# Local book benchmarks

Reproduce with `bun install --frozen-lockfile` and `bun run bench`. The [harness](https://github.com/avhn/depthbook/blob/main/scripts/bench.ts) measures synchronous in-memory operations, not WebSocket throughput, React rendering or exchange latency.

Measured 2026-12-19 on Apple M4 Pro, arm64, Darwin 27.2.0, Bun 1.5.0. Median of five timed samples following 2,000 warmup operations per case. Initial depth: 1,000 bids and 1,000 asks spaced 0.1 apart. Each delta changes one bid. Inputs are prebuilt. No network, JSON parsing, checksum or subscriber scheduling is included.

| Operation                                                         | Iterations per sample | Median operations/s |
| ----------------------------------------------------------------- | --------------------: | ------------------: |
| Delete all bids best-first, then reinsert, repeating              |               100,000 |          11,266,389 |
| Replace an existing size                                          |               100,000 |          20,630,608 |
| Replace and read 20 fresh levels on both sides                    |                20,000 |             672,814 |
| Replace and read 20 fresh groups per side, tick 1                 |                 4,000 |              10,231 |
| Baseline: replace and sort all 1,000 bid keys, read the twentieth |                10,000 |             128,014 |

Every read comes after a write, so no view comes from the cache. The grouped case visits roughly ten raw levels per bucket and performs exact integer decimal arithmetic. One delete or insert counts as one operation, not a pair. The baseline deliberately sorts just one already ordered side and does not construct rows or calculate totals. It is a simple reference strategy, not a like-for-like benchmark against another library.

At this depth the map plus sorted key array avoids sorting all keys on every read. Replacements do not move keys. Binary search finds the place of a new or removed price quickly, but shifting the array takes longer the deeper the book is. A tree or chunked index could win on much deeper, high-churn books. Rebenchmark with the intended feed distribution before choosing a structure. These local measurements are not a performance guarantee.
