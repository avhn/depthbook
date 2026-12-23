import { Book, idle, positive, unsynced } from "./book.js";
import { createClock, defaults } from "./time.js";
import {
  BookError,
  type Adapter,
  type OrderBookOptions,
  type OrderBook,
  type Scheduler,
  type BookEvents,
  type BookSnapshot,
  type SyncStatus,
  type Frame,
  type Feed,
  type Cancel,
  type SnapshotRequest,
  type Socket,
} from "./types.js";

async function load(url: string, signal: AbortSignal): Promise<unknown> {
  const response = await fetch(url, { signal, credentials: "omit" });
  if (response.ok) return response.json();
  const { status } = response;
  // 400 and 404 are answers about the request itself, so repeating it cannot help.
  const refused = status === 400 || status === 404;
  // 429 and 418 count requests by the minute. A browser may hide how long to wait.
  const isBusy = status === 429 || status === 418;
  // A simulated answer in somebody's test may have no headers.
  const header = response.headers?.get("retry-after") ?? "";
  const wait = Number(header) * 1000 || Date.parse(header) - Date.now() || (isBusy ? 60000 : 0);
  // An overloaded exchange may never finish its explanation, so do not wait for that.
  const reason = isBusy || wait > 0 ? "" : (await response.text()).slice(0, 200);
  throw new BookError(refused ? "rejected" : "transport", `HTTP ${status} ${reason}`.trimEnd(), {
    retryAfterMs: Math.max(0, wait),
  });
}

function open(url: string): Socket {
  if (typeof WebSocket === "undefined") {
    throw new BookError("rejected", "This runtime has no WebSocket. Pass one as transport.socket");
  }
  const native = new WebSocket(url);
  const socket: Socket = {
    onopen: null,
    onmessage: null,
    onerror: null,
    onclose: null,
    send: (text) => native.send(text),
    close: () => native.close(),
  };
  native.onopen = () => socket.onopen?.();
  native.onmessage = (event) => socket.onmessage?.(event);
  native.onerror = () => socket.onerror?.();
  native.onclose = (event) => socket.onclose?.(event);
  return socket;
}

function reasonOf(cause: unknown) {
  try {
    return String(cause instanceof Error ? cause.message : cause);
  } catch {
    // Anything can be thrown, even an object without a text form.
    return "Unknown error";
  }
}

function createNotifications(
  market: string,
  read: () => BookSnapshot,
  takeTurn: (step: () => void) => void,
  scheduler: Scheduler,
  intervalMs?: number,
) {
  const listeners: { [K in keyof BookEvents]: Set<(payload: BookEvents[K]) => void> } = {
    status: new Set(),
    error: new Set(),
    update: new Set(),
    resync: new Set(),
  };
  // The update that listeners have not heard about yet, and the interval it waits for.
  let pending: { cancel?: Cancel; needsFrame?: boolean } | undefined;
  let isFramePending = false;
  let heard: BookSnapshot | undefined;

  /** In a test, the console can throw. In the middle of a turn, that has to wait for its end. */
  function log(error: BookError) {
    try {
      console.error(error);
    } catch (cause) {
      takeTurn(() => {
        throw cause;
      });
    }
  }

  // Returns false when nobody is listening or when not everybody has heard it.
  function emit<K extends keyof BookEvents>(key: K, payload: BookEvents[K]) {
    const current = [...listeners[key]];
    for (const listener of current) {
      // An earlier one can remove another.
      if (!listeners[key].has(listener)) continue;
      // An earlier listener can close or restart the book. The others hear about that instead.
      if (key !== "error" && payload !== (key === "update" ? read() : read().status)) return false;
      try {
        listener(payload);
      } catch (cause) {
        const message = `${market}: A listener for "${key}" threw: ${reasonOf(cause)}`;
        const error = new BookError("listener", message, { cause });
        if (key === "error" || !emit("error", error)) log(error);
      }
    }
    return current.length > 0;
  }

  // Coalesce renders, not transitions. Listeners get the latest snapshot, however many there were.
  function flushUpdate() {
    if (!pending) return;
    const { cancel } = pending;
    const snapshot = read();
    heard = snapshot;
    pending = undefined;
    // This can change the book, and so can a listener. Then the others hear about that instead.
    cancel?.();
    emit("update", snapshot);
  }

  function schedule(status?: SyncStatus) {
    // An earlier frame can come between a change and this, while a connection stops.
    if (read() === heard || !listeners.update.size) return;
    const isNew = !pending;
    const update = (pending ??= {});
    if (isNew && intervalMs !== undefined) {
      update.cancel = scheduler.after(intervalMs, () => takeTurn(flushUpdate));
    }
    // The scheduler can change the book, and then everybody has heard already.
    if (update !== pending) return update.cancel?.();
    // Prices can wait for the interval, but not a status that takes them away. A hidden tab has no
    // frames, so the interval still counts there.
    if (status || intervalMs === undefined) update.needsFrame = true;
    if (!update.needsFrame || isFramePending) return;
    isFramePending = true;
    scheduler.frame(() => {
      isFramePending = false;
      // The interval may have been faster. Then the next prices wait for their own.
      takeTurn(() => pending?.needsFrame && flushUpdate());
    });
  }

  function notify(status?: SyncStatus) {
    schedule(status);
    if (status) emit("status", status);
  }

  const off: OrderBook["off"] = (key, listener) => {
    listeners[key].delete(listener);
    if (listeners.update.size) return;
    // Nobody is left to wait for it.
    pending?.cancel?.();
    pending = undefined;
  };
  const on: OrderBook["on"] = (key, listener) => {
    listeners[key].add(listener);
    let isActive = true;
    return () => {
      // Somebody may have added the same listener again since.
      if (isActive) off(key, listener);
      isActive = false;
    };
  };
  return { emit, log, notify, on, off };
}

// Say more about a failure, and keep what a program needs to know about it.
function explain(
  context: string,
  cause: unknown,
  hint = "",
  origin = cause instanceof BookError ? cause.cause : cause,
) {
  const known = cause instanceof BookError;
  return new BookError(known ? cause.code : "transport", `${context}: ${reasonOf(cause)}${hint}`, {
    ...(origin !== undefined && { cause: origin }),
    retryAfterMs: known ? cause.retryAfterMs : 0,
  });
}

// Where a request goes. Only the host, because the rest of an address can hold a key.
function to(url: string) {
  const host = /^\w+:\/\/(?:[^/?#]*@)?([^/?#@]+)/.exec(url)?.[1];
  return host ? ` to ${host}` : "";
}

function print(data: unknown) {
  if (typeof data === "string") return data;
  try {
    return String(
      JSON.stringify(data, (_, value: unknown) =>
        typeof value === "bigint" ? `${value}n` : value,
      ),
    );
  } catch {
    // A cycle, for example.
    return "";
  }
}

// Read exchange data. If that fails, quote it, because the message itself is the best clue.
function decode<T>(data: unknown, parse: () => T): T {
  try {
    return parse();
  } catch (cause) {
    // Any other code is a decision by the adapter, such as a refusal.
    if (cause instanceof BookError && cause.code !== "invalid") throw cause;
    const text = print(data);
    const sample = text.length > 200 ? `${text.slice(0, 200)}...` : text;
    const where = sample && ` in ${sample}`;
    throw new BookError("invalid", reasonOf(cause) + where, { cause });
  }
}

const isSequence = (value: unknown) => Number.isSafeInteger(value) && Number(value) >= 0;

// How many updates may wait for a snapshot.
const maxBuffered = 4096;

// A book and how far it has got.
interface Progress {
  book: Book;
  // Metadata of the last accepted frame.
  latest: Pick<BookSnapshot, "seq" | "ts" | "checksum">;
  // Whether the first update still has to be joined to the snapshot.
  isJoining: boolean;
}

interface Connection extends Progress {
  live: boolean;
  // Whether a message is being applied. Until all of it has been, it can still prove a loss.
  isApplying: boolean;
  // Accepted frames that are not in the published count yet.
  updates: number;
  // Exchange time of the last snapshot or change, but not of a heartbeat.
  changedTs: number;
  readonly stop: Cancel;
}

/** Create the order book of one market. It stays idle until you call `start`, so it is safe to
 * create while a server renders. Throws a `RangeError` if a number in the options is not a
 * positive integer.
 * @example
 * const book = createOrderBook({ adapter: okx, symbol: "BTC-USDT" });
 * book.on("error", (error) => console.warn(error.code, error.message));
 * book.subscribe(() => console.log(book.getView({ levels: 1 })));
 * book.start();
 */
export function createOrderBook<S extends string, O extends object = Record<string, never>>(
  options: OrderBookOptions<S, O>,
): OrderBook {
  const {
    adapter,
    symbol,
    adapterOptions,
    scheduler = defaults,
    transport = {},
    staleMs = 30000,
    intervalMs,
    depthLimit,
  } = options;
  positive(staleMs, "staleMs");
  if (intervalMs !== undefined) positive(intervalMs, "intervalMs");
  if (depthLimit !== undefined) positive(depthLimit, "depthLimit");

  const market = `${adapter.name} ${symbol}`;
  const now = createClock(scheduler);
  let state = idle;
  const { emit, log, notify, on, off } = createNotifications(
    market,
    () => state,
    takeTurn,
    scheduler,
    intervalMs,
  );
  // Readers see the active connection. A spare one synchronizes out of sight, to check the
  // active one or to replace it.
  let active: Connection | undefined;
  let spare: Connection | undefined;
  let isReplacing = false;
  let cancelRetry: Cancel | undefined;
  let generation = 0;
  let attempt = 0;
  let running = false;
  // When the next spare connection is due, and how long to wait for the one after it.
  let checkAt = 0;
  let checkMs = staleMs;
  let failedChecks = 0;
  // How long the exchange refuses to answer. That holds for all connections.
  let refusedUntil = 0;
  // Keep unbridged or partially replayed data out of render paths, even for synchronous readers.
  // Outside of this function it would end up in the bundle of every adapter.
  const emptyBook = new Book();

  // One step at a time. A callback can make a socket deliver the next message early, and that has
  // to wait until the current one has been judged as a whole. Closing and failing never wait.
  const steps: (() => void)[] = [];
  function takeTurn(step: () => void) {
    if (steps.push(step) > 1) return;
    const errors: unknown[] = [];
    for (const next of steps) {
      try {
        next();
      } catch (error) {
        errors.push(error);
      }
    }
    steps.length = 0;
    if (errors.length) throw errors[0];
  }

  type Stoppable = { readonly stop?: Cancel | undefined } | undefined;

  function stop(finished: Stoppable) {
    // This may synchronously read the book or start another transition.
    try {
      finished?.stop?.();
    } catch (cause) {
      emit("error", new BookError("transport", `${market}: Failed to close the socket`, { cause }));
    }
  }

  function publish(change: Partial<BookSnapshot>, ...finished: Stoppable[]) {
    const version = state.version + 1;
    state = { ...state, ...change, version };
    finished.forEach(stop);
    // Whatever changed the book while something stopped has told everybody already.
    if (state.version === version) notify(change.status);
  }

  function reset(status: SyncStatus) {
    // Disown everything before stopping it, so nothing that it still delivers counts.
    generation++;
    const finished = [active, spare, { stop: cancelRetry }];
    active = undefined;
    spare = undefined;
    isReplacing = false;
    cancelRetry = undefined;
    publish({ ...unsynced, status }, ...finished);
  }

  function retryAfter(delayMs: number) {
    const ownGeneration = generation;
    const retryAt = now() + delayMs;
    // The scheduler can close or restart the book.
    const isDue = () => running && generation === ownGeneration;
    // A timer stands still while a computer sleeps, so look at the clock in between.
    function wait() {
      const left = retryAt - now();
      if (!isDue()) return;
      if (left <= 0) {
        connect(false);
        return;
      }
      const cancel = scheduler.after(Math.min(5000, left), wait);
      if (isDue()) cancelRetry = cancel;
      else cancel();
    }
    wait();
  }

  // Books that were opened together do not all check at the same moment.
  function planCheck(ms: number) {
    checkAt = now() + Math.max(ms, waitLeft()) * (1 + scheduler.random() / 2);
  }

  function waitLeft() {
    return Math.max(0, refusedUntil - now());
  }

  function postpone({ retryAfterMs }: BookError) {
    if (!(retryAfterMs > 0) || retryAfterMs <= waitLeft()) return;
    refusedUntil = now() + retryAfterMs;
    planCheck(checkAt - now());
  }

  function connect(asSpare: boolean) {
    const abort = new AbortController();
    const buffered: Frame[] = [];
    let activeSocket: Socket | undefined;
    let cancelWatch: Cancel | undefined;
    let cancelPing: Cancel | undefined;
    let awaited: string;
    let staleAt: number;
    let closesAt = Infinity;
    let changed = false;
    // The request for the next snapshot, the updates since then, and how long the next one waits.
    let renewal: { readonly updates: Frame[]; readonly abort: AbortController } | undefined;
    let pausedUntil = 0;
    const self: Connection = {
      book: emptyBook,
      latest: unsynced,
      isJoining: true,
      live: false,
      isApplying: false,
      updates: 0,
      changedTs: 0,
      stop() {
        cancelWatch?.();
        cancelPing?.();
        abort.abort();
        renewal?.abort.abort();
        activeSocket?.close();
      },
    };
    const isCurrent = () => self === active || self === spare;

    // The book goes on without this second connection, and opens another one later.
    function withdraw() {
      const ownGeneration = generation;
      spare = undefined;
      stop(self);
      // Stopping it can restart the book, which has a plan of its own then.
      if (generation === ownGeneration) planCheck(checkMs);
    }

    function fail(cause: unknown) {
      if (!isCurrent()) return;
      // Name the market, because an app can log several books.
      const error = explain(market, cause);
      // Look again, because reading what was thrown can run code that closes the book.
      if (isCurrent()) postpone(error);
      if (!isCurrent()) return;
      const refused = error.code === "rejected";
      if (self === spare && !refused && (checkMs < staleMs || ++failedChecks < 3)) {
        // The spare connection failed, not the book. After three in a row without a change in
        // between, nobody can tell whether the prices still hold, so the book starts over. The
        // quick attempts to replace a connection prove nothing about it.
        withdraw();
        return;
      }
      const maxDelay = Math.min(30000, 500 * 2 ** attempt);
      const delayMs = Math.round(waitLeft() + maxDelay * (0.5 + scheduler.random() / 2));
      // The scheduler can close the book as well.
      if (!isCurrent()) return;
      const nextGeneration = generation + 1;
      // Asking again cannot change a refusal, so wait for the next start().
      running = !refused;
      try {
        reset(
          refused
            ? { state: "error", error }
            : { state: "resyncing", error, attempt: ++attempt, delayMs, delay: delayMs },
        );
        // A book that will stay empty must not do so without a word.
        if (!emit("error", error) && refused) log(error);
        if (state.status.state === "resyncing") emit("resync", state.status);
      } finally {
        // In a test, the console can throw. The book goes on all the same. Reset advances once.
        // Any further change means a listener took over the lifecycle.
        if (generation === nextGeneration) retryAfter(delayMs);
      }
    }

    // Opening, messages, the snapshot and every timer go through here.
    function guard(run: () => void) {
      takeTurn(() => {
        if (!isCurrent()) return;
        try {
          run();
        } catch (error) {
          fail(error);
        }
      });
    }

    // No timer outlives its connection, even if the scheduler closes the book.
    function later(ms: number, run: () => void) {
      const cancel = scheduler.after(ms, () => guard(run));
      if (!isCurrent()) cancel();
      return cancel;
    }

    function waitFor(what: string) {
      awaited = what;
      staleAt = now() + staleMs;
    }

    // One timer looks after every deadline, so a message only has to note the time. It looks every
    // five seconds. After a computer has slept, old prices would otherwise look live until the rest
    // of `staleMs` has passed.
    function watch() {
      const isLive = () => self === active && self.live;
      const time = now();
      if (time >= staleAt) throw new BookError("stale", `Waited ${staleMs} ms for ${awaited}`);
      if (isPauseOver()) giveUpRenewal();
      // This connection works, but it will not for long. The second one takes over as soon as it
      // has caught up, whatever changes until then. There may be less than a minute for that, so
      // the first attempts follow each other quickly.
      if (isLive() && !isReplacing && time >= closesAt) {
        isReplacing = true;
        checkMs = staleMs / 16;
        planCheck(0);
      }
      // The exchange still answers, but no level has changed. Either the market is quiet or the
      // subscription died without a word. A second connection finds out, and takes over if it
      // synchronizes. Each check doubles the wait for the next one, and each change shortens it
      // a little, so it settles above the usual pause between two changes.
      if (isLive() && !spare && time >= checkAt) {
        checkMs = Math.min(checkMs * 2, staleMs * 16);
        connect(true);
      }
      let next = staleAt;
      if (isLive() && !spare) next = Math.min(next, checkAt, isReplacing ? Infinity : closesAt);
      cancelWatch?.();
      cancelWatch = later(Math.min(5000, next - time), watch);
    }

    function markChanged(feed: Feed) {
      if (!isReplacing) {
        checkMs = Math.max(staleMs, Math.floor(checkMs * 0.99));
        planCheck(checkMs);
        const unneeded = spare;
        spare = undefined;
        stop(unneeded);
      }
      if (self.book.left() >= 0.5 || renewal || !isPauseOver() || waitLeft()) return;
      // The next request has to wait for the answer to this one, but not for longer than that.
      pause(staleMs);
      // Even asking for the time can run code that closes the book.
      if (isCurrent()) renew(feed);
    }

    // An answer that takes too long is not worth the updates that wait for it.
    function giveUpRenewal() {
      const late = renewal;
      renewal = undefined;
      late?.abort.abort();
    }

    function isPauseOver() {
      return now() >= pausedUntil;
    }

    function pause(ms: number) {
      pausedUntil = now() + ms;
    }

    // A larger snapshot lasts longer and costs more of what the exchange allows.
    function pauseAfter({ limit = 0 }: SnapshotRequest) {
      pause(limit * 5);
    }

    // Half of the snapshot is used up, but the stream is fine. So get another snapshot and join it
    // to the updates out of sight. If that fails, the book still has what it had, and asks again
    // with a later change.
    function renew(feed: Feed) {
      const rest = feed.snapshot!;
      const updates: Frame[] = [];
      const current = { updates, abort: new AbortController() };
      renewal = current;
      function finish() {
        if (renewal !== current) return false;
        // The rest of an answer that nobody has read goes too.
        giveUpRenewal();
        pauseAfter(rest);
        return true;
      }
      function refuse(error: unknown) {
        if (self !== active || !(error instanceof BookError)) return;
        // Every other request would be refused too, so the book must not go on as if it were not.
        if (error.code === "rejected") fail(error);
        else postpone(error);
      }
      function join(json: unknown) {
        if (!finish()) return;
        const next: Progress = { book: createBook(feed), latest: unsynced, isJoining: true };
        try {
          advance(next, readSnapshot(rest, json));
          for (const frame of updates) advance(next, frame);
        } catch (error) {
          refuse(error);
          return;
        }
        // A server can lag, and the book never goes back in time.
        if (self !== active || next.latest.seq! < self.latest.seq!) return;
        Object.assign(self, next);
        self.updates++;
        publishLatest();
      }
      request(rest, current.abort.signal, join, (error) => {
        if (finish()) refuse(error);
      });
    }

    function publishLatest(status?: SyncStatus, replaced?: Connection) {
      const updates = state.updates + self.updates;
      self.updates = 0;
      publish({ ...self.latest, updates, ...(status && { status }) }, replaced);
    }

    function markLive(ping: string | undefined) {
      waitFor("any message");
      checkMs = Math.max(staleMs, checkMs);
      planCheck(checkMs);
      if (!isCurrent()) return;
      self.live = true;
      failedChecks = 0;
      if (self === spare) {
        const replaced = active;
        active = self;
        spare = undefined;
        isReplacing = false;
        publishLatest(undefined, replaced);
      } else {
        attempt = 0;
        publishLatest({ state: "live" });
      }
      schedulePing(ping);
    }

    // The message after a ping starts the wait for the next one. If a ping did that, it would be a
    // chain of timers. Browsers slow those down in a hidden tab, and without its answers a quiet
    // market looks dead.
    function schedulePing(text: string | undefined) {
      if (!text || cancelPing) return;
      cancelPing = later(Math.min(15000, Math.ceil(staleMs / 2)), () => {
        cancelPing = undefined;
        activeSocket?.send(text);
      });
    }

    // Returns true to apply the frame and false to drop a stale delta. Throws on a gap or bad
    // metadata.
    function checkSequence(target: Progress, frame: Frame) {
      const previous = target.latest.seq;
      const { seq, firstSeq = seq, ts } = frame;
      if (!isSequence(seq) || !isSequence(firstSeq) || !Number.isFinite(ts)) {
        throw new BookError("invalid", `Invalid seq ${seq}, firstSeq ${firstSeq} or ts ${ts}`);
      }
      // It does not matter what was missing before a snapshot. If both its number and its time are
      // lower, it is not the latest one.
      if (frame.kind === "snapshot") {
        if (seq >= previous! || ts >= target.latest.ts!) return true;
        throw new BookError("gap", `Snapshot ${seq} is older than ${previous}`);
      }
      if (previous === null) throw new BookError("gap", "Expected a snapshot before any update");
      const verdict = adapter.sequence(previous, frame, target.isJoining);
      if (verdict === "drop") return false;
      if (verdict !== "apply") {
        throw new BookError("gap", `Update ${frame.seq} does not follow ${previous}`);
      }
      target.isJoining = false;
      return true;
    }

    // Returns false if there was nothing to do. A callback can close or restart the book in here.
    // That does no harm, because nobody reads what is left of this connection.
    function advance(target: Progress, frame: Frame) {
      return isCurrent() && decode(frame, () => applyTo(target, frame));
    }

    function applyTo(target: Progress, frame: Frame) {
      if (!checkSequence(target, frame) || !isCurrent()) return false;
      target.book.apply(frame);
      if (frame.checksum !== undefined) {
        if (!adapter.checksum) throw new BookError("rejected", "The adapter has no `checksum`");
        if (target.book.checksum(adapter.checksum) !== frame.checksum) {
          throw new BookError("checksum", `Checksum mismatch after update ${frame.seq}`);
        }
      }
      target.latest = {
        seq: frame.seq,
        ts: frame.ts,
        checksum: frame.checksum === undefined ? "unavailable" : "verified",
      };
      return true;
    }

    function apply(frame: Frame) {
      const isFirst = self.latest.seq === null;
      if (renewal && renewal.updates.push(frame) > maxBuffered) giveUpRenewal();
      if (!advance(self, frame)) return;
      self.updates++;
      // Sequenced heartbeats are accepted too, but only a change proves the subscription. A
      // snapshot is one, even if it is empty.
      const isChange = frame.kind === "snapshot" || frame.bids.length + frame.asks.length > 0;
      if (isChange) self.changedTs = frame.ts;
      changed ||= !isFirst && isChange;
    }

    function replay(frame: Frame) {
      apply(frame);
      waitFor("an update after the snapshot");
      for (const delta of buffered.splice(0)) apply(delta);
    }

    // A second connection takes over only when it is at least as new as the first, because its
    // server can lag. The numbers of a requested snapshot can be compared. Other feeds may count
    // per connection, so their times have to do, and two changes can have the same one.
    function isBehind(feed: Feed) {
      if (!active || active === self) return false;
      if (feed.snapshot) return self.latest.seq! < active.latest.seq!;
      const ahead = self.changedTs - active.changedTs;
      return ahead < 0 || (!ahead && !self.book.equals(active.book));
    }

    // Tell everybody once per message, because each of its frames could have failed.
    function settle(feed: Feed, isConfirmed: boolean) {
      self.isApplying = false;
      // Applying it can have closed the book.
      if (!isCurrent()) return;
      // This counts before anybody hears of the change, because a listener can end a check.
      if (changed && self === active) failedChecks = 0;
      if (self.live) {
        if (self.updates) publishLatest();
      } else {
        // An update has to connect to a REST snapshot first. If there is none, the exchange has
        // to confirm it. The first update is still checked when it comes.
        const isConnected = !feed.snapshot || !self.isJoining || isConfirmed;
        if (self.latest.seq !== null && isConnected && !isBehind(feed)) markLive(feed.ping);
      }
      if (changed && self === active) markChanged(feed);
      changed = false;
    }

    function receive(feed: Feed, text: unknown) {
      if (typeof text !== "string") throw new BookError("invalid", "Expected a text message");
      const content = decode(text, () => {
        const result = feed.parse(text);
        // This fails here, with a quote, if an adapter has returned something else.
        return typeof result === "string" ? result : [...result];
      });
      const frames = typeof content === "string" ? [] : content;
      // It says so to all of its connections, and limits how many an address may open at once.
      if (content === "closing") {
        closesAt = Math.min(closesAt, now() + scheduler.random() * 20000);
      }
      // Until the book is live only progress counts, however much the exchange has to say.
      if (self.live) {
        waitFor("any message");
        schedulePing(feed.ping);
      }
      self.isApplying = true;
      for (const frame of frames) {
        if (feed.snapshot && self.latest.seq === null) {
          if (frame.kind !== "delta") {
            throw new BookError("gap", "Expected the snapshot from its request, not the socket");
          }
          if (buffered.length >= maxBuffered) {
            throw new BookError("gap", "Too many updates before the snapshot");
          }
          buffered.push(frame);
        } else if (self.latest.seq === null) {
          replay(frame);
        } else {
          apply(frame);
        }
      }
      settle(feed, content === "confirmed");
      // In a hidden tab the timer can be a minute late, but messages are not.
      if (!isReplacing && now() >= closesAt && isCurrent()) watch();
    }

    function readSnapshot(rest: SnapshotRequest, json: unknown) {
      const frame: Frame | undefined = decode(json, () => rest.parse(json));
      if (frame?.kind === "snapshot") return frame;
      throw new BookError("rejected", "The adapter has made no snapshot of the answer");
    }

    function receiveSnapshot(feed: Feed, socket: Socket, json: unknown) {
      replay(readSnapshot(feed.snapshot!, json));
      pauseAfter(feed.snapshot!);
      settle(feed, false);
      // A quiet market may send no update for minutes. Ask instead of waiting for one.
      if (feed.ping && !self.live && isCurrent()) socket.send(feed.ping);
    }

    function subscribe(feed: Feed, socket: Socket) {
      // While this one was opening, the exchange may have refused a request of the active one.
      if (feed.snapshot && waitLeft() && self === spare) {
        withdraw();
        return;
      }
      waitFor("a snapshot");
      for (const text of feed.subscribe ?? []) if (isCurrent()) socket.send(text);
      if (feed.snapshot && isCurrent()) {
        request(feed.snapshot, abort.signal, (json) => receiveSnapshot(feed, socket, json), fail);
      }
    }

    function request(
      { url }: SnapshotRequest,
      signal: AbortSignal,
      receiveJson: (json: unknown) => void,
      refuse: (error: BookError) => void,
    ) {
      function refused(cause: unknown) {
        // Browsers hide the answer to a failed cross-origin request.
        const isHidden = cause instanceof TypeError;
        const hint = isHidden ? " (in a browser, an unknown symbol looks like this too)" : "";
        guard(() => refuse(explain(`Snapshot request${to(url)} failed`, cause, hint, cause)));
      }
      try {
        const answer = (transport.fetch ?? load)(url, signal);
        void answer.then((json) => guard(() => receiveJson(json)), refused);
      } catch (cause) {
        refused(cause);
      }
    }

    function createBook({ depth, snapshot, surplus }: Feed) {
      return new Book(depthLimit, depth, snapshot?.limit, surplus === "gap");
    }

    if (asSpare) {
      spare = self;
    } else {
      generation++;
      active = self;
    }
    function openSocket() {
      const feed = adapter.connect(symbol, adapterOptions);
      // Zero would empty the book, or replace its connection without end.
      for (const value of [feed.depth, feed.snapshot?.limit, feed.lifetimeMs]) {
        if (value === undefined || (Number.isInteger(value) && value > 0)) continue;
        throw new BookError("rejected", "depth, limit and lifetimeMs must be positive integers");
      }
      if (!isCurrent()) return;
      const socket = (transport.socket ?? open)(feed.url);
      // A synchronous close inside the factory ran before it could return this socket.
      if (!isCurrent()) {
        socket.close();
        return;
      }
      activeSocket = socket;
      self.book = createBook(feed);
      // Books that were opened together do not all leave together.
      closesAt = now() + (feed.lifetimeMs ?? Infinity) * (0.8 + scheduler.random() / 10);
      waitFor("a connection");
      watch();
      const connection = `Connection${to(feed.url)}`;
      socket.onerror = () => fail(new BookError("transport", `${connection} failed`));
      socket.onclose = (event) => {
        const detail = [event?.code, event?.reason].filter(Boolean).join(" ");
        fail(new BookError("transport", `${connection} closed${detail && ` (${detail})`}`));
      };
      socket.onopen = () => guard(() => subscribe(feed, socket));
      socket.onmessage = ({ data }) => guard(() => receive(feed, data));
    }

    takeTurn(() => {
      try {
        if (isCurrent()) openSocket();
      } catch (error) {
        // Say so after start() has returned. Whoever adds a listener next still hears about it,
        // like the effect of a component whose hook has started the book.
        queueMicrotask(() => fail(error));
      }
    });
  }

  return {
    on,
    off,
    subscribe: (listener) => on("update", listener),
    getView: (viewOptions) =>
      (state.status.state === "live" && active && !active.isApplying
        ? active.book
        : emptyBook
      ).view(viewOptions),
    getSnapshot: () => state,
    start() {
      if (running) return;
      running = true;
      attempt = 0;
      checkMs = staleMs;
      const nextGeneration = generation + 1;
      try {
        reset({ state: "connecting" });
      } finally {
        // A listener may have closed the book.
        if (generation === nextGeneration) connect(false);
      }
    },
    close() {
      if (state.status.state === "closed") return;
      running = false;
      reset({ state: "closed" });
    },
  };
}

/** Describe a feed of your own. Annotate the parameters of `connect`, and the allowed symbols
 * and options follow from them. The options can be left out, so give them a default.
 * @example
 * const custom = defineAdapter({
 *   name: "Custom",
 *   connect: (symbol: "BTC-USD" | "ETH-USD") => ({
 *     url: `wss://feed.example.com/${symbol}`,
 *     parse: (text) => [JSON.parse(text) as Frame],
 *   }),
 *   sequence: (previous, { seq }) => (seq === previous + 1 ? "apply" : "gap"),
 * });
 */
export function defineAdapter<S extends string, O extends object = Record<string, never>>(
  adapter: Adapter<S, O> & { readonly connect: (symbol: S, options?: O) => Feed },
): Adapter<S, O> {
  // TypeScript lets a method ask for options that can be missing, but not a property.
  return adapter;
}
