import type { Feed } from "depthbook";
import { binance } from "depthbook/binance";
import { coinbase } from "depthbook/coinbase";
import { okx } from "depthbook/okx";
import { kraken } from "depthbook/kraken";
import { bybit } from "depthbook/bybit";
import { array, object, parse } from "../src/wire.js";

// Preserve original wire envelopes. Crop only initial depth, not subsequent diffs.
function crop(text: string) {
  const m = parse(text);
  if (m.action === "snapshot") {
    const row = object(array(m.data)[0]);
    row.bids = array(row.bids).slice(0, 20);
    row.asks = array(row.asks).slice(0, 20);
  }
  if (m.channel === "l2_data")
    for (const raw of array(m.events)) {
      const event = object(raw);
      if (event.type !== "snapshot") continue;
      const updates = array(event.updates).map(object);
      event.updates = ["bid", "offer"].flatMap((side) =>
        updates
          .filter((row) => row.side === side)
          .sort(
            (a, b) => (Number(a.price_level) - Number(b.price_level)) * (side === "bid" ? -1 : 1),
          )
          .slice(0, 20),
      );
    }
  return m;
}
async function record(name: string, feed: Feed) {
  const socket = new WebSocket(feed.url);
  const messages: unknown[] = [];
  let rest: unknown,
    sequence: number | undefined,
    count = 0;
  const complete = Promise.withResolvers<void>();
  const timeout = setTimeout(() => complete.reject(new Error(`${name} capture timed out`)), 15000);
  const diffs: number[] = [];
  socket.onerror = () => complete.reject(new Error(`${name} connection failed`));
  socket.onopen = () => {
    for (const text of feed.subscribe ?? []) socket.send(text);
    const snapshot = feed.snapshot;
    if (snapshot)
      void fetch(snapshot.url)
        .then((response) => response.json())
        .then((json) => {
          rest = json;
          sequence = snapshot.parse(json).seq;
        })
        .catch(complete.reject);
  };
  socket.onmessage = (event) => {
    try {
      const text = String(event.data);
      const frames = feed.parse(text);
      if (typeof frames === "string") return;
      // Kraken checksums include trailing zeros from JSON number tokens. Never reserialize.
      if (name.startsWith("kraken-")) {
        if (frames.length) messages.push(text);
      } else if (!name.startsWith("bybit-") || frames.length) messages.push(crop(text));
      for (const frame of frames) {
        if (frame.kind === "snapshot") sequence = frame.seq;
        if (frame.kind === "delta" && frame.bids.length + frame.asks.length > 0)
          diffs.push(frame.seq);
      }
      if (sequence !== undefined) {
        count = diffs.filter((id) => id > sequence!).length;
        if (count >= 4) complete.resolve();
      }
    } catch (error) {
      complete.reject(error);
    }
  };
  try {
    await complete.promise;
    const bytes = await Bun.write(
      `tests/fixtures/${name}.json`,
      JSON.stringify({ rest, messages }) + "\n",
    );
    console.log(name, bytes, "bytes", messages.length, "frames", count, "updates");
  } finally {
    clearTimeout(timeout);
    socket.close();
  }
}
for (const base of ["BTC", "ETH"] as const) {
  await record(`binance-${base}`, binance.connect(`${base}USDT`, { limit: 100 } as object));
  await record(`okx-${base}`, okx.connect(`${base}-USDT`));
  await record(`coinbase-${base}`, coinbase.connect(`${base}-USD`));
  await record(`kraken-${base}`, kraken.connect(`${base}/USD`, { depth: 10 }));
  await record(`bybit-${base}`, bybit.connect(`${base}USDT`));
}
