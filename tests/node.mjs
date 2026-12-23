// What Node.js users get, checked with Node.js itself: `node --test tests/node.mjs`, after a build.
// Bun runs all other tests on the sources. This one imports the built package by its name and
// talks to a WebSocket server on this computer, with nothing simulated in between.
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { createHash } from "node:crypto";
import { once } from "node:events";
import { createServer } from "node:http";
import { createRequire } from "node:module";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { promisify } from "node:util";
import {
  createOrderBook as original,
  defineAdapter,
  readOrderBook,
  streamOrderBook,
} from "depthbook";
import { createMockFeed } from "depthbook/testing";

const run = promisify(execFile);

/** A text message of up to 125 bytes, which all of these are. */
function encode(message) {
  const text = Buffer.from(JSON.stringify(message));
  return Buffer.concat([Buffer.from([0x81, text.length]), text]);
}

/** An exchange that sends `messages` to everybody who connects. */
async function exchange(messages) {
  const server = createServer();
  server.on("upgrade", ({ headers }, socket) => {
    const key = `${headers["sec-websocket-key"]}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`;
    const accept = createHash("sha1").update(key).digest("base64");
    socket.write(
      `HTTP/1.1 101 Switching Protocols\r\nUpgrade: websocket\r\nConnection: Upgrade\r\nSec-WebSocket-Accept: ${accept}\r\n\r\n`,
    );
    for (const message of messages) socket.write(encode(message));
    // The first message of the client is the end of the connection. Confirm it.
    socket.once("data", () => socket.end(Buffer.from([0x88, 0])));
    socket.on("error", () => {});
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const adapter = defineAdapter({
    name: "Local",
    connect: () => ({
      url: `ws://127.0.0.1:${server.address().port}`,
      parse: (text) => [JSON.parse(text)],
    }),
    sequence: (previous, { seq }) => (seq === previous + 1 ? "apply" : "gap"),
  });
  return { market: { adapter, symbol: "X" }, stop: () => server.close() };
}
const snapshot = { kind: "snapshot", seq: 1, ts: 5, bids: [["9", "1"]], asks: [["11", "2"]] };
const change = { kind: "delta", seq: 2, ts: 6, bids: [["10", "3"]], asks: [] };

test("reads a book over a real connection", async () => {
  const { market, stop } = await exchange([snapshot]);
  const { bids, asks, ts } = await readOrderBook(market);
  assert.deepEqual([bids[0].price, asks[0].price, ts], ["9", "11", 5]);
  stop();
});

test("follows a book over a real connection, and hears about a loss", async () => {
  const { market, stop } = await exchange([snapshot, change, { ...change, seq: 4 }]);
  const codes = [];
  for await (const { error } of streamOrderBook(market)) {
    if (error) codes.push(error.code);
    if (codes.length === 2) break;
  }
  assert.deepEqual(codes, ["gap", "gap"]);
  stop();
});

test("a script ends by itself after its last line", async () => {
  const { market, stop } = await exchange([snapshot]);
  const { port } = new URL(market.adapter.connect("X").url);
  const script = `
    import { defineAdapter, readOrderBook } from "depthbook";
    const adapter = defineAdapter({
      name: "Local",
      connect: () => ({ url: "ws://127.0.0.1:${port}", parse: (text) => [JSON.parse(text)] }),
      sequence: () => "gap",
    });
    const { mid } = await readOrderBook({ adapter, symbol: "X", intervalMs: 60_000 });
    console.log(mid);
  `;
  const options = { timeout: 5000, cwd: new URL("..", import.meta.url) };
  const { stdout } = await run(
    process.execPath,
    ["--input-type=module", "--eval", script],
    options,
  );
  assert.equal(stdout, "10\n");
  stop();
});

test("the simulated market needs no network", async () => {
  const { bids } = await readOrderBook(createMockFeed().options, { levels: 5 });
  assert.equal(bids.length, 5);
});

test("the command line runs", async () => {
  const command = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
  const { stdout } = await run(process.execPath, [command, "--help"]);
  assert.match(stdout, /^Usage: depthbook <exchange> <symbol>/);
  await assert.rejects(run(process.execPath, [command, "nowhere"]), {
    code: 2,
    stderr: /^Unknown exchange "nowhere"/,
  });
});

test("CommonJS gets the same library", () => {
  const { createOrderBook } = createRequire(import.meta.url)("depthbook");
  assert.equal(createOrderBook, original);
});
