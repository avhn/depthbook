# What a book costs

`bun run bench` records the messages of half a minute of BTC trading on every exchange and replays them at full speed. The numbers below are from 23 December 2026, on an Apple M4 Pro with Bun 1.5.0, and each is the fastest of 40 rounds. They cover everything from the text of a message to the updated book: reading the JSON, checking the sequence, sorting the levels and verifying Kraken's checksum. The network and the rendering are not included.

| BTC on   | Updates per second | Processor time per second | First snapshot | Reading 20 rows | Reading 20 groups | Memory |
| -------- | -----------------: | ------------------------: | -------------: | --------------: | ----------------: | -----: |
| Binance  |                 10 |                   0.12 ms |         0.2 ms |            2 us |            246 us | 350 kB |
| OKX      |                 10 |                   0.09 ms |         0.1 ms |            2 us |            133 us | 160 kB |
| Coinbase |                 20 |                   0.94 ms |         7.4 ms |            3 us |            125 us | 7.6 MB |
| Kraken   |                219 |                   1.98 ms |         0.1 ms |            2 us |             61 us |  50 kB |
| Bybit    |                 40 |                   0.09 ms |       < 0.1 ms |            2 us |             20 us |  30 kB |

The third column is the time that all messages of one second took together. Kraken was the busiest with 2 milliseconds, or 0.2 percent of one core. The [limits of the exchanges](usage-policy.md#exchanges) are reached long before the processor is busy.

A microsecond (us) is a thousandth of a millisecond.

You can call `getView` as often as you like. The first call after an update builds the rows, and every other one with the same options returns the same object.

A grouped view takes longer because it adds up every level in its groups, with exact decimal arithmetic. The groups in this run were 10 dollars wide. On Binance 20 of them held hundreds of levels, while the 50 levels of Bybit fill only two or three. Groups are built only when somebody asks, which a component does once per frame at most.

Coinbase needs more memory than the others because it sends all of its levels, about 38,000 in this market. The other four send between 50 and 1,000 per side.

Showing a book costs more than all of this, because React and the browser have to draw it. The [demo](https://avhn.github.io/depthbook/) measures that on your computer, and the [README](https://github.com/avhn/depthbook/blob/main/README.md#reading-the-book) has the result of one run.
