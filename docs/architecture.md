# Architecture

## From a frame to a pixel

Each `createOrderBook` owns one instrument and one active generation. The adapter translates text into absolute level assignments. The engine validates ordering, updates the sorted sides, verifies any available checksum and replaces the metadata snapshot. A reader projects the ordered levels on demand. React subscribes to the same store as an imperative consumer.

```mermaid
stateDiagram-v2
    [*] --> idle
    idle --> connecting: start
    connecting --> buffering: socket opened
    buffering --> snapshot: ready to request initial depth
    snapshot --> replaying: snapshot accepted
    replaying --> live: bridge complete or inline snapshot
    live --> live: valid frame
    connecting --> error: transport failure
    snapshot --> error: invalid snapshot
    replaying --> error: gap or checksum mismatch
    live --> error: gap, integrity or transport failure
    live --> stale: timeout
    snapshot --> stale: timeout
    stale --> resyncing
    error --> resyncing
    resyncing --> connecting: retry timer
    live --> closed: close
    resyncing --> closed: close
    closed --> connecting: start
```

The diagram shows principal transitions. `close()` is valid from every phase. The watchdog covers connection establishment and replay as well as live traffic. A generation counter invalidates late socket callbacks and unresolved HTTP completions before cancellation. Recovery empties the visible book, closes the socket, aborts REST and schedules a fresh attempt. The delay is half to all of `min(30000, 500 * 2^n)` ms with `n` starting at zero and resetting on live. The buffer is capped at 4096 frames. A missing bridge times out even if old packets keep arriving.

## Synchronization contracts

| Exchange                | Snapshot                         | Continuity rule                                                                   | Integrity boundary                                                |
| ----------------------- | -------------------------------- | --------------------------------------------------------------------------------- | ----------------------------------------------------------------- |
| Binance spot            | REST plus buffered diffs         | Bridge `lastUpdateId + 1`, then consecutive ranges                                | No CRC; unseen levels outside the initial window are unknown      |
| OKX books               | Inline                           | Link `prevSeqId` to prior `seqId`, including reset and idle cases                 | Current checksum fixed at zero; legacy signed CRC32 only          |
| Coinbase Advanced Trade | Inline                           | Consecutive connection-wide `sequence_num`, including control messages            | No CRC                                                            |
| Kraken v2               | Inline                           | No wire sequence; local counter restarts on reconnect                             | Live unsigned CRC32 over best 10 asks and bids, not deeper levels |
| Bybit v5 spot           | Inline and replacement snapshots | Increasing delta `u`; drop duplicates, resync on regression, replace on snapshots | No CRC or promise of contiguous update IDs                        |

### Binance spot

1. Open the public `@depth` stream and buffer diffs while loading `/api/v3/depth`. Let `L` be `lastUpdateId`.
2. Drop already-covered ranges ending at `u <= L`. Do not display a snapshot without a bridge.
3. Apply the first range only if `U <= L + 1 <= u`. Use absolute sizes for the whole event, including any overlap. Subsequent ranges must start at `previous u + 1` exactly.
4. A gap, duplicate after the bridge, malformed range, buffer overflow or timeout starts a new connection. Strict continuation intentionally favors replay over guessing whether a late packet is harmless.

The public [market-data-only hosts](https://github.com/binance/binance-spot-api-docs/blob/master/faqs/market_data_only.md) avoid user endpoints. See [diff depth streams](https://developers.binance.com/docs/binance-spot-api-docs/web-socket-streams). REST only supplies a finite window. Levels beyond it are unknown until a diff mentions them. Even a continuous stream cannot reconstruct untouched prices outside the initial window. Choose snapshot depth for the display and expected churn.

### OKX books

An inline snapshot starts with `prevSeqId = -1`. Each update must link `prevSeqId` to the last `seqId`. An unchanged ID with empty sides is valid. A lower ID is valid on a linked maintenance reset. Do not require a `+1` increment. Keep at most the feed's 400 levels per side after an entire batch, not after each row. See the [order book channel](https://www.okx.com/docs-v5/en/#order-book-trading-market-data-ws-order-book-channel).

[OKX retired live checksums on 2026-06-23](https://www.okx.com/docs-v5/log_en/#2026-06-23-deprecation-of-checksum-field-in-order-book-channels). The current fixed zero is **unavailable**, not proof of integrity. For older nonzero values, alternate bid price, bid size, ask price and ask size for the first 25 levels of each side. Skip exhausted sides. Join with colons without reformatting decimals and compute the signed IEEE CRC32. The legacy example begins `3366.1:7:3366.8:9:3366:6:3368:8`; tests use independent signed reference values. A genuine historic CRC of zero cannot be distinguished from the placeholder. Application-level ping is independent of the data watchdog: a pong alone does not make old quotes fresh.

### Coinbase Advanced Trade

One product per socket. Subscribe to public [level2](https://docs.cdp.coinbase.com/api-reference/advanced-trade-api/websocket/level2) plus [heartbeats](https://docs.cdp.coinbase.com/coinbase-app/advanced-trade-apis/websocket/websocket-channels). `new_quantity` replaces the previous size. `offer` is the ask side. Batch all events of an `l2_data` envelope into one normalized frame. After the snapshot, check connection-wide `sequence_num` on every envelope, including `subscriptions` and `heartbeats`. Treat these as empty deltas. Filtering those envelopes before sequencing would create false gaps in the recorded streams.

### Kraken v2

The public `book` stream has no exchange sequence. `seq` counts accepted book envelopes locally from 1 on each connection; it cannot prove that a message arrived. Apply the complete batch in order and then truncate to the subscribed depth. Kraken does not send explicit deletions for all displaced prices. The adapter tracks the subscription window and emits the missing zero-size removals.

For the [Kraken checksum](https://docs.kraken.com/api/docs/guides/spot-ws-book-v2/), concatenate price and quantity for the best ten asks ascending, then ten bids descending. Remove each field's decimal point and leading zeros but retain trailing zeros. Compare the unsigned CRC32 with the message before publishing the candidate. A mismatch forces resync. This does not detect all changes below the first ten levels. Kraken sends JSON numbers, not decimal strings. The adapter needs `JSON.parse` reviver `context.source` to preserve their spelling. Replay raw text and see [runtime requirements](usage-policy.md#kraken-runtime-requirement).

### Bybit v5 spot

[Bybit](https://bybit-exchange.github.io/docs/v5/websocket/public/orderbook) publishes update ID `u` and cross-depth sequence `seq`. The adapter stores `u` in the normalized sequence. Accept a larger delta ID, drop an equal one and reconnect on a regression. Neither ID guarantees a contiguous stream: forward jumps do not prove that a frame was lost. There is no checksum. Depth 1 publishes only snapshots. Every snapshot is authoritative, including repeated IDs and `u = 1` after restart. After the initial snapshot, one normalized batch removes all previous levels and installs both new sides with a replacement marker; a consumer never sees the intermediate empty book.

## Precision and depth

A side stores numeric keys in a best-first array and original decimal `[price, size]` pairs in a map. Snapshot construction sorts once. Existing-price replacements are expected O(1). Insert/delete locate the index in O(log n) and shift up to O(n) elements. Unaggregated reads of k levels are O(k); grouped reads visit all raw levels required to complete k buckets. See the [measured tradeoff](benchmarks.md).

Raw text accepts plain nonnegative decimal notation up to 100 characters, no exponent, sign or whitespace. Price and grouping must be positive. Zero size deletes. Sequence identifiers must be nonnegative safe integers. Distinct prices mapping to the same numeric key cannot coexist: a detected collision invalidates the generation. Different textual scales of the same price update the same level. Choose markets whose ticks are distinguishable as JavaScript numbers.

For a positive tick `t`, bids use `floor(price / t) * t`, asks use `ceil(price / t) * t`. The implementation aligns decimal scales with `bigint`, so `0.30` on a `0.05` grid stays put. Group sizes are summed at the finest observed scale. Display totals, imbalance, spread and mid use floating point and can exhibit rounding. They are not settlement values.

`depthLimit` trims the raw input to each view before grouping. The engine deliberately keeps reserve levels behind that boundary so deleting the best price can promote the next known level. A hard local storage cap would silently lose that information. Protocol depth and display depth are separate. Full feeds and long-running streams can consume substantial memory. `levels` cuts the final display after grouping.

## Publication and proof boundaries

Frames with a checksum are applied to a private copy of the sorted keys and maps. Only a successful check promotes that candidate. This adds O(n) work to a checksummed update, not to ordinary live feeds. Recovery discards the generation and clears visible prices and live status before any cancellation callback runs. If a listener changes the status synchronously, dispatch stops delivering the superseded transition. `getView` exposes an empty book while syncing. The engine mutates on every accepted frame and invalidates cached projections. `getSnapshot()` replaces its readonly reference only on state changes. Each pending render callback reads the latest version, not a queued sequence of stale snapshots. The default is `requestAnimationFrame` or a 16 ms timer. Explicit `intervalMs` overrides it. Status, error and retry notifications are immediate. Browser background throttling can delay renders and watchdog timers.

`useSyncExternalStore` subscribes to those coalesced updates. Each selector caches one result per snapshot; primitive selections allow React to skip unchanged values. Virtualization bounds mounted row count, not parsing or grouped projection cost.

The [generated test](../tests/property.test.ts) compares complete valid streams to independent maps sorted only on read. It injects gaps, duplicate and swapped frames, covered events and stale snapshots across a randomized REST completion point. Each invalid history must emit a resync and clear prices. [Boundary tests](../tests/boundaries.test.ts) cover late or missing snapshots and the queue limit. These are executable checks, not a proof of exchange correctness or network reliability.
