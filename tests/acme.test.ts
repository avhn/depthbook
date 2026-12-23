import { expect, test } from "bun:test";
import { createOrderBook } from "depthbook";
import { createReplay } from "depthbook/testing";
import { acme } from "../examples/recipes/adapter.js";

function open() {
  const replay = createReplay();
  const book = createOrderBook({
    adapter: acme,
    symbol: "ABC-USD",
    transport: replay.transport,
  });
  book.on("error", () => {});
  book.start();
  replay.open();
  return { book, replay };
}

test("adds an update to the snapshot and notices when one is missing", () => {
  const { book, replay } = open();
  replay.send({ full: true, id: 7, time: 1, bids: [["10.02", "2"]], asks: [["10.05", "1"]] });
  replay.send({ heartbeat: true });
  replay.send({ id: 8, after: 7, time: 2, bids: [["10.03", "3"]], asks: [["10.05", "0"]] });
  expect(book.getView().bids.map(({ price }) => price)).toEqual(["10.03", "10.02"]);
  expect(book.getView().asks).toEqual([]);
  replay.send({ id: 10, after: 9, time: 3, bids: [["10.04", "1"]], asks: [] });
  expect(book.getView().bids).toEqual([]);
  expect(book.getSnapshot().status).toMatchObject({ state: "resyncing", error: { code: "gap" } });
  book.close();
});

test("does not repeat a request that was refused", () => {
  const { book, replay } = open();
  replay.send({ error: "Unknown symbol" });
  expect(book.getSnapshot().status).toMatchObject({
    state: "error",
    error: { code: "rejected", message: "Acme ABC-USD: Unknown symbol" },
  });
});
