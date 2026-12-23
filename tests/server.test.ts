import { expect, spyOn, test, type Mock } from "bun:test";
import { once } from "node:events";
import type { AddressInfo } from "node:net";
import { createDemoMarket } from "depthbook/testing";
import { serve } from "../examples/recipes/server.js";

/** A simulated market that counts how often its connections were closed. */
function market() {
  const feed = createDemoMarket({ random: () => 0.5 });
  feed.setRate(100);
  const closed: Mock<() => void>[] = [];
  const transport = {
    socket() {
      const socket = feed.options.transport!.socket!("mock:");
      closed.push(spyOn(socket, "close"));
      return socket;
    },
  };
  const closes = () => closed.map(({ mock }) => mock.calls.length);
  return { ...feed, options: { ...feed.options, transport }, closes };
}

test("a server answers from one book, and says when it has no prices", async () => {
  const { options, dropUpdate, closes } = market();
  const { promise: failure, resolve } = Promise.withResolvers<unknown>();
  const log = spyOn(console, "warn").mockImplementation(resolve);
  const server = serve(options, 0);
  try {
    await once(server, "listening");
    const { port } = server.address() as AddressInfo;
    // The browser that other tests simulate has a fetch of its own, which asks for CORS.
    const answer = async () => {
      const response = await Bun.fetch(`http://127.0.0.1:${port}`);
      return { status: response.status, body: (await response.json()) as object };
    };
    const { status, body } = await answer();
    expect(status).toBe(200);
    expect(body).toMatchObject({ mid: 47000, spread: 2 });
    const sides = Object.values(body).filter(Array.isArray);
    expect(sides.map((rows) => rows.length)).toEqual([10, 10]);

    dropUpdate();
    expect(await failure).toMatch(/^Simulated DEMO: Update \d+ does not follow \d+$/);
    expect(closes()).toEqual([1]);
    expect(await answer()).toEqual({ status: 503, body: { error: "Not in sync" } });
    while ((await answer()).status === 503) await Bun.sleep(20);
  } finally {
    // The book ends with the server, so that nothing keeps the process alive.
    server.close();
    log.mockRestore();
  }
  await once(server, "close");
  expect(closes()).toEqual([1, 1]);
});

test("a server that cannot start opens no connection", async () => {
  const other = serve(market().options, 0);
  try {
    await once(other, "listening");
    const { options, closes } = market();
    const server = serve(options, (other.address() as AddressInfo).port);
    const [error] = (await once(server, "error")) as [NodeJS.ErrnoException];
    expect(error.code).toBe("EADDRINUSE");
    expect(closes()).toEqual([]);
  } finally {
    other.close();
  }
});
