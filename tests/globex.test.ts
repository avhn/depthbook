import { expect, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { createReplay } from "depthbook/testing";
import { globex } from "../examples/recipes/snapshot.js";
import { clock } from "./helper.js";

const snapshot = { id: 7, time: 1, bids: [["10.02", "2"]], asks: [["10.05", "1"]] };
const update = (from: number, to: number, price: string) => ({
  from,
  to,
  time: to,
  bids: [[price, "1"]],
  asks: [],
});

async function open(...early: object[]) {
  const replay = createReplay({ snapshot });
  const book = createOrderBook({
    adapter: globex,
    symbol: "ABC_USD",
    transport: replay.transport,
    scheduler: clock().scheduler,
  });
  book.start();
  replay.open();
  for (const message of early) replay.send(message);
  // The answer to the request takes a moment.
  await Promise.resolve();
  return { book, replay, best: () => book.getView().bids[0]?.price };
}

test("joins the updates that waited for the snapshot", async () => {
  const { book, replay, best } = await open(update(3, 5, "10.03"), update(6, 9, "10.04"));
  expect(book.getView().bids.map(({ price }) => price)).toEqual(["10.04", "10.02"]);
  replay.send(update(10, 10, "10.05"));
  expect(best()).toBe("10.05");
  replay.send(update(10, 11, "10.06"));
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", error: { code: "gap" } });
});

test("an update without a range, or with one that ends before it begins, fits nowhere", async () => {
  const { from: _, ...endless } = update(9, 9, "10.03");
  for (const broken of [endless, update(9, 7, "10.03")]) {
    const { book, replay } = await open(update(8, 8, "10.02"));
    expect(book.getSnapshot().status.state).toBe("live");
    replay.send(broken);
    expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
  }
  const { book } = await open(endless);
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});

test("a range that begins with something else than a number is refused", async () => {
  for (const from of [null, "", "9", -1, 8.5]) {
    const { book, replay } = await open(update(8, 8, "10.02"));
    replay.send({ ...update(9, 9, "10.03"), from });
    expect(book.getSnapshot().status).toMatchObject({ error: { code: "invalid" } });
  }
});

test("a quiet market is live once the ping has been answered", async () => {
  const { book, replay, best } = await open();
  expect(book.getSnapshot().status.state).toBe("connecting");
  replay.send("pong");
  expect(best()).toBe("10.02");
  // The first update still has to follow the snapshot.
  replay.send(update(9, 9, "10.03"));
  expect(book.getSnapshot().status).toMatchObject({ error: { code: "gap" } });
});
