import { defineAdapter, type Frame, type Level } from "depthbook";

interface Sides {
  readonly time: number;
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
}
// {"id":7,"time":1766500000100,"bids":[["10.02","2"]],"asks":[["10.05","1"]]}
interface Snapshot extends Sides {
  readonly id: number;
}
// {"from":6,"to":9,"time":1766500000123,"bids":[["10.02","0"]],"asks":[]}
interface Update extends Sides {
  readonly from: number;
  readonly to: number;
}

export const globex = defineAdapter({
  name: "Globex",
  connect: (symbol: `${string}_${string}`) => ({
    url: `wss://globex.example/updates/${symbol}`,
    ping: "ping",
    // Requested as soon as the socket is open. Updates wait until it is there.
    snapshot: {
      url: `https://globex.example/book/${symbol}?levels=500`,
      limit: 500,
      parse(json): Frame {
        const { id: seq, time: ts, bids, asks } = json as Snapshot;
        return { kind: "snapshot", seq, ts, bids, asks };
      },
    },
    parse(text): Frame[] | "confirmed" {
      // Asked right after the snapshot. No update came before the answer, so none is missing.
      if (text === "pong") return "confirmed";
      const { from: firstSeq, to: seq, time: ts, bids, asks } = JSON.parse(text) as Update;
      return [{ kind: "delta", firstSeq, seq, ts, bids, asks }];
    },
  }),
  // Without a first number, an update fits nowhere, because no comparison with NaN is true.
  sequence(previous, { firstSeq = NaN, seq }, first) {
    const next = previous + 1;
    // The snapshot has some of the updates that waited, and the next one may begin inside of it.
    if (first && seq < next) return "drop";
    const follows = first ? firstSeq <= next : firstSeq === next;
    return follows && seq >= next ? "apply" : "gap";
  },
});
