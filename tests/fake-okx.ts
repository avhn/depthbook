// OKX without a network. tests/cli.test.ts loads this into the process that it starts, before the
// command line. The variable OKX says how the exchange behaves, in one word or more:
// - quiet: one snapshot and nothing else
// - steady: a change every 10 ms
// - timed: the same, and it writes to stderr when something is printed, in milliseconds
// - busy: the same, but the third change is lost on the first connection
// - deep: more text than fits into a pipe
// - sellers: nobody wants to buy
// - empty: nobody wants to buy or sell
// - cheap: prices that JavaScript would print as 1e-7
// - unknown: no such market
// - broken: an error whose text would move the cursor
// - silent: no answer at all
const mode = process.env.OKX ?? "quiet";
let connections = 0;

const book = {
  ts: "1700000000000",
  checksum: 0,
  asks: [
    ["100.2", "0.5"],
    ["100.3", "1.25"],
    ["101", "10"],
  ],
  bids: [
    ["100.1", "2"],
    ["100", "0.5"],
    ["99.5", "7"],
  ],
};

if (mode.includes("timed")) {
  const { stdout, stderr } = process;
  const write = stdout.write.bind(stdout) as (...rest: unknown[]) => boolean;
  stdout.write = (...rest: unknown[]) => {
    stderr.write(`${performance.now()}\n`);
    return write(...rest);
  };
}
if (mode === "sellers" || mode === "empty") book.bids = [];
if (mode === "empty") book.asks = [];
if (mode === "cheap") {
  book.bids = [["0.0000001", "5"]];
  book.asks = [["0.0000002", "5"]];
}
if (mode.includes("deep")) {
  const rows = (first: number, step: 1 | -1) =>
    Array.from({ length: 400 }, (_, index) => [
      `${first + index * step}.0000000000`,
      "1.23456789012345678901",
    ]);
  book.bids = rows(47000, -1);
  book.asks = rows(47001, 1);
}

class FakeSocket {
  onopen?: () => void;
  onmessage?: (event: { data: string }) => void;
  // Like a real one, it keeps the process alive until the exchange confirms the end.
  private open = setInterval(() => {}, 1000);
  private trade?: ReturnType<typeof setInterval>;
  private index = ++connections;
  constructor() {
    setTimeout(() => this.onopen?.(), 1);
  }
  private answer(message: object) {
    this.onmessage?.({ data: JSON.stringify(message) });
  }
  send(text: string) {
    if (mode === "silent" || text === "ping") return;
    if (mode === "unknown") {
      this.answer({ event: "error", code: "60018", msg: "No such market" });
      return;
    }
    if (mode === "broken") {
      this.answer({ event: "error", code: "50001", msg: "<html>\r\n\t\x1b[2JOut of service" });
      return;
    }
    const { args } = JSON.parse(text) as { args: [{ channel: string; instId: string }] };
    const [arg] = args;
    this.answer({ arg, action: "snapshot", data: [{ ...book, seqId: 1, prevSeqId: -1 }] });
    if (mode !== "busy" && !mode.includes("steady")) return;
    let seqId = 1;
    this.trade = setInterval(() => {
      const prevSeqId = seqId++;
      if (mode === "busy" && seqId === 4 && this.index === 1) return;
      const change = { ...book, asks: [], bids: [["100.1", String(seqId)]], seqId, prevSeqId };
      this.answer({ arg, action: "update", data: [change] });
    }, 10);
  }
  close() {
    clearInterval(this.trade);
    void this.open;
  }
}
Object.assign(globalThis, { WebSocket: FakeSocket });

export {};
