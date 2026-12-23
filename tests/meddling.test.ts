import { expect, test } from "bun:test";
import fc from "fast-check";
import {
  BookError,
  createOrderBook,
  defineAdapter,
  type BookSnapshot,
  type Frame,
  type Level,
  type Scheduler,
  type Socket,
} from "depthbook";
import { clock, network } from "./helper.js";

// Everything that a book calls belongs to somebody else. Any of it may close or restart the book,
// make a message arrive early or take a long time. Here everything does, at random, while an
// exchange that mostly behaves sends its updates over a slow network.
test("a book survives whatever its callbacks do", async () => {
  await fc.assert(
    fc.asyncProperty(
      fc.infiniteStream(fc.nat(99)),
      fc.boolean(),
      fc.boolean(),
      fc.constantFrom(undefined, 5001),
      async (dice, hasRest, isImmediate, intervalMs) => {
        const roll = () => Number(dice.next().value);
        const chance = (percent: number) => roll() < percent;
        let isCalm = false;
        // The book catches what its callbacks throw, so they write down what they find.
        const problems: unknown[] = [];

        // The market is the size of its best bid after each update. Quiet updates repeat it, and
        // every other one is larger than all before. For some of the time there are three more
        // bids, so a snapshot that contains them is used up when they go.
        const history = [1];
        const deeper = (seq: number) => (history[seq]! % 12 < 6 ? ["8", "7", "6"] : []);
        const latest = () => history.length - 1;
        const lagging = () => Math.max(0, latest() - (isCalm ? 0 : roll() % 2));
        const quiet = chance(50) ? 100 : 30;
        function read(seq: number, kind: Frame["kind"]): Frame {
          const isQuiet = kind === "delta" && history[seq] === history[seq - 1];
          const gone = kind === "delta" && !deeper(seq).length ? deeper(seq - 1) : [];
          return {
            kind,
            seq,
            ts: seq,
            bids: isQuiet
              ? []
              : [
                  ["9", String(history[seq])],
                  ...deeper(seq).map((price): Level => [price, "1"]),
                  ...gone.map((price): Level => [price, "0"]),
                ],
            asks: kind === "delta" ? [] : [["11", "1"]],
            ...(chance(20) && { checksum: isCalm || chance(97) ? 1 : 2 }),
          };
        }
        const updates = (from: number) =>
          history.slice(from).map((_, index) => read(from + index, "delta"));

        // What the exchange has sent on each connection and the network has not delivered yet.
        const mail = new Map<Socket, string[]>();
        function move() {
          const first = history.length;
          for (let count = roll() % 3; count >= 0; count--) {
            history.push(chance(quiet) ? history.at(-1)! : history.length + 1);
          }
          const message = JSON.stringify(updates(first));
          for (const messages of mail.values()) {
            if (isCalm || chance(98)) messages.push(message);
            // Now and then the exchange announces that it will close a connection.
            if (!isCalm && chance(10)) messages.push("closing");
          }
        }
        function subscribe(socket: Socket) {
          const seq = lagging();
          const first = [read(seq, "snapshot"), ...updates(seq + 1)];
          mail.set(socket, hasRest ? [] : [JSON.stringify(first)]);
        }
        function deliver(socket: Socket | undefined) {
          const data = socket && mail.get(socket)?.shift();
          if (data) socket.onmessage?.({ data });
        }

        // A live book shows nothing while it applies a message, because the rest of it can still
        // prove a loss. This is the version of the book when it last read one.
        let readingAt = -1;

        // Whoever speaks last wins, also when one call happens inside another.
        let wanted = false;
        function start() {
          wanted = true;
          book.start();
        }
        function close() {
          wanted = false;
          book.close();
        }
        let nesting = 0;
        function meddle() {
          check();
          if (isCalm || nesting > 2 || !chance(3)) return;
          nesting++;
          try {
            if (chance(40)) deliver(net.sockets.at(-1 - (roll() % 2)));
            if (chance(20)) time.advance(roll());
            if (chance(20)) screen.advance(chance(50) ? 16 : 5001);
            if (chance(40)) close();
            if (chance(40)) start();
          } catch (error) {
            problems.push(error);
          }
          nesting--;
        }
        // An exchange can also turn the market down, which ends the attempts like close() does.
        // While a connection opens, the book says so a moment later, and not at all if somebody
        // closes it before.
        let refusal: BookError | undefined;
        function answer<T>(give: () => T, isOpening = false) {
          const before = book.getSnapshot();
          meddle();
          if (isCalm || book.getSnapshot() !== before || !chance(1)) return give();
          const reason = new BookError("rejected", "Unknown symbol");
          const forget = () => {
            if (refusal === reason) refusal = undefined;
          };
          if (isOpening) queueMicrotask(() => queueMicrotask(forget));
          refusal = reason;
          throw reason;
        }

        const time = clock();
        const screen = clock();
        // The time of day jumps when a computer wakes up or somebody sets its clock.
        let skew = 0;
        const planned =
          ({ scheduler }: { scheduler: Scheduler }): Scheduler["after"] =>
          (ms, run) => {
            meddle();
            const cancel = scheduler.after(ms, run);
            return () => {
              cancel();
              meddle();
            };
          };
        const net = network();
        const book = createOrderBook({
          adapter: defineAdapter({
            name: "test",
            connect: () => {
              const give = () => ({
                url: "test",
                ping: "ping",
                subscribe: ["log in", "subscribe"],
                parse: (text: string) =>
                  answer(() => {
                    readingAt = book.getSnapshot().version;
                    if (text === "closing") return text;
                    return text === "pong" ? "confirmed" : (JSON.parse(text) as Frame[]);
                  }),
                ...(hasRest && {
                  snapshot: {
                    url: "rest",
                    limit: 4,
                    parse: (seq: unknown) => answer(() => read(Number(seq), "snapshot")),
                  },
                }),
              });
              return answer(give, true);
            },
            sequence(previous, { seq }, first) {
              if (!wanted) problems.push("Asked about an update after closing");
              meddle();
              if (first && seq <= previous) return "drop";
              return seq === previous + 1 ? "apply" : "gap";
            },
            checksum() {
              if (!wanted) problems.push("Asked for a checksum after closing");
              meddle();
              return 1;
            },
          }),
          symbol: "X",
          staleMs: 100,
          intervalMs,
          scheduler: {
            now() {
              if (chance(20)) meddle();
              return time.now() + skew;
            },
            // No other timer has this length. It belongs to the listeners, not to a connection.
            after: (ms, run) => planned(ms === intervalMs ? screen : time)(ms, run),
            frame(run) {
              if (isImmediate) run();
              else planned(screen)(16, run);
            },
            random() {
              meddle();
              // Zero is the shortest wait, and the most interesting one.
              return chance(50) ? 0 : roll() / 100;
            },
          },
          transport: {
            socket(url) {
              meddle();
              net.transport.socket!(url);
              const socket = net.sockets.at(-1)!;
              socket.send = (text) => {
                if (socket.closed) problems.push(`Sent ${text} after closing`);
                if (text === "subscribe") subscribe(socket);
                if (text === "ping") mail.get(socket)!.push("pong");
                meddle();
                // Some answers come before send() returns.
                if (chance(20)) deliver(socket);
              };
              socket.close = () => {
                socket.closed = true;
                socket.onclose?.({ code: 1000 });
                meddle();
              };
              return socket;
            },
            fetch(_url, signal) {
              if (signal.aborted) problems.push("Asked for a snapshot after closing");
              meddle();
              signal.addEventListener("abort", meddle);
              // The market can move on while this is on its way.
              if (isCalm || chance(95)) return Promise.resolve(lagging());
              // Some requests are never answered.
              if (chance(50)) return new Promise(() => {});
              const isBusy = chance(50);
              return Promise.reject(
                isBusy
                  ? new BookError("transport", "Busy", { retryAfterMs: 50 })
                  : new Error("Offline"),
              );
            },
          },
        });
        let renders = 0;
        const heard: (BookSnapshot | undefined)[] = [undefined, undefined];
        // Two of each, because the first one can change what the second is about to hear.
        for (let index = 0; index < 2; index++) {
          book.on("update", (snapshot) => {
            renders++;
            if (snapshot !== book.getSnapshot()) problems.push("Late update");
            if (snapshot.version <= (heard[index]?.version ?? -1)) {
              problems.push("The same update twice");
            }
            heard[index] = snapshot;
            const isBlank = !book.getView().bids.length;
            if (isBlank && snapshot.status.state === "live") problems.push("Told too early");
            meddle();
          });
          for (const event of ["status", "resync"] as const) {
            book.on(event, (status) => {
              if (status !== book.getSnapshot().status) problems.push(`Late ${status.state}`);
              if (index === 0 && status.state === "error" && status.error.code === "rejected") {
                if (!refusal) problems.push("Refused without a reason");
                refusal = undefined;
                wanted = false;
              }
              meddle();
            });
          }
          book.on("error", () => meddle());
        }

        // True at any moment, even in the middle of a change: a live book shows what the market
        // was at its sequence number and never goes back, and any other shows nothing.
        let newest = 0;
        function check() {
          const { status, seq, ts, version } = book.getSnapshot();
          const isLive = status.state === "live";
          const { bids } = book.getView();
          if (!isLive && (seq ?? ts) !== null) problems.push(`${status.state} at ${seq}`);
          const shown = Number(bids[0]?.size ?? 0);
          const right = isLive ? history[seq ?? -1] : 0;
          if (isLive && !shown && version === readingAt) return;
          if (shown !== right) problems.push(`${status.state} at ${seq}: ${shown}, not ${right}`);
          if (isLive && bids.length !== deeper(seq!).length + 1) problems.push("A wrong level");
          if (isLive && shown < newest) problems.push(`Went back from ${newest} to ${shown}`);
          newest = shown;
        }
        // True once a call has returned.
        function checkSettled() {
          readingAt = -1;
          check();
          expect(problems).toEqual([]);
          expect(screen.tasks.size).toBeLessThanOrEqual(intervalMs ? 2 : 1);
          const { state } = book.getSnapshot().status;
          const connections = net.sockets.filter((socket) => !socket.closed).length;
          if (!wanted) {
            expect(["closed", "error"]).toContain(state);
            expect([connections, time.tasks.size]).toEqual([0, 0]);
            return;
          }
          expect(["idle", "closed", "error"]).not.toContain(state);
          if (refusal && state !== "live") return;
          // Between two attempts there is none, and a live book can have a second one.
          expect(connections).toBeGreaterThanOrEqual(state === "resyncing" ? 0 : 1);
          expect(connections).toBeLessThanOrEqual(state === "live" ? 2 : 1);
          // Something always comes next, a deadline or another attempt.
          expect(time.tasks.size).toBeGreaterThan(0);
        }

        // A connection that fails while it opens, for example because that took too long, says so a
        // moment later.
        async function settle() {
          if (wanted && !refusal && !time.tasks.size) await Promise.resolve();
          checkSettled();
        }

        // Nobody waits longer than a frame for a status or an interval for prices, unless the book
        // changes again in the meantime.
        function showFrame() {
          const now = book.getSnapshot();
          const isUnchanged = () => book.getSnapshot() === now;
          screen.advance(16);
          for (const last of heard) if (isUnchanged()) expect(last?.status).toBe(now.status);
          if (intervalMs) screen.advance(intervalMs - 16);
          for (const last of heard) if (isUnchanged()) expect(last).toBe(now);
        }

        const opened = new Set<Socket>();
        function open(socket: Socket) {
          opened.add(socket);
          socket.onopen?.();
        }
        start();
        await settle();
        for (let step = 0; step < 100; step++) {
          const current = net.sockets.filter((socket) => !socket.closed);
          // Now and then a connection that should be gone still has something to say.
          const talking = current.length && chance(95) ? current : net.sockets;
          const socket = talking[roll() % talking.length];
          const { status } = book.getSnapshot();
          const action = roll();
          if (refusal && chance(50)) await Promise.resolve();
          else if (!wanted && chance(50)) start();
          else if (status.state === "resyncing" && chance(50)) time.advance(status.delayMs);
          else if (action < 1) close();
          else if (action < 2) skew += (roll() - 50) * 10;
          else if (action < 21) time.advance(roll() / 2);
          else if (action < 27) showFrame();
          else if (action < 40) await Promise.resolve();
          else if (action < 50) move();
          else if (!socket) continue;
          else if (!opened.has(socket)) open(socket);
          else if (action < 51) socket.onclose?.({ code: 1006 });
          else deliver(socket);
          await settle();
        }

        // Whatever happened, the next start brings the book back and tells everybody.
        isCalm = true;
        close();
        screen.advance(16);
        renders = 0;
        start();
        const socket = net.sockets.at(-1)!;
        open(socket);
        await Promise.resolve();
        while (mail.get(socket)!.length) deliver(socket);
        checkSettled();
        expect(book.getSnapshot()).toMatchObject({ status: { state: "live" }, seq: latest() });
        screen.advance(16);
        if (isImmediate) expect(renders).toBeGreaterThan(2);
        else expect(renders).toBe(2);
      },
    ),
    { numRuns: Number(process.env.RUNS ?? 1000) },
  );
}, 60_000);
