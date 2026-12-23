import { expect, test } from "bun:test";
import { BookError } from "depthbook";
import { coinbase } from "depthbook/coinbase";
import { kraken } from "depthbook/kraken";
import { read } from "./helper.js";

const cases = {
  Coinbase: (timestamp: string) =>
    read(
      coinbase.connect("BTC-USD"),
      JSON.stringify({
        channel: "l2_data",
        sequence_num: 0,
        timestamp,
        events: [{ type: "snapshot", product_id: "BTC-USD", updates: [] }],
      }),
    )[0]?.ts,
  Kraken: (timestamp: string) =>
    read(
      kraken.connect("BTC/USD"),
      JSON.stringify({
        channel: "book",
        type: "snapshot",
        data: [{ symbol: "BTC/USD", timestamp, bids: [], asks: [], checksum: 0 }],
      }),
    )[0]?.ts,
};
for (const [name, parse] of Object.entries(cases)) {
  test(`${name} rejects impossible dates before runtime normalization`, () => {
    for (const value of [
      "2026-02-30T00:00:00Z",
      "2026-02-29T01:02:03+03:00",
      "1900-02-29T00:00:00Z",
      "2100-02-29T00:00:00Z",
      "2024-04-31T23:30:00-04:00",
      "2026-00-01T00:00:00Z",
      "2026-13-01T00:00:00Z",
      "2026-05-00T00:00:00Z",
      "2026-01-01T24:00:00Z",
      "2026-01-01T00:60:00Z",
      "2026-01-01T00:00:61Z",
      "2026-01-01T00:00:00+24:00",
      "2026-01-01T00:00:00-00:60",
      "2026-01-01T00:00:00",
    ])
      expect(() => parse(value), value).toThrow(BookError);
  });
  test(`${name} accepts leap days and validates the local calendar before applying offsets`, () => {
    expect(parse("2000-02-29T00:00:00Z")).toBe(Date.UTC(2000, 1, 29));
    expect(parse("2024-02-29T23:59:59.123456789-01:00")).toBe(Date.UTC(2024, 2, 1, 0, 59, 59, 123));
    expect(parse("2026-03-01T00:15:00+01:30")).toBe(Date.UTC(2026, 1, 28, 22, 45));
  });
}
