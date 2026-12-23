import { BookError, defineAdapter, type Frame, type Level } from "depthbook";

// {"id":8,"after":7,"time":1766500000123,"bids":[["10.02","0"],["10.01","5"]],"asks":[]}
interface Update {
  readonly full?: boolean;
  readonly id: number;
  readonly after?: number;
  readonly time: number;
  readonly bids: readonly Level[];
  readonly asks: readonly Level[];
}
// A heartbeat, or the answer to a ping or a subscription.
interface Reply {
  readonly error?: string;
  readonly bids?: undefined;
}

export const acme = defineAdapter({
  name: "Acme",
  connect: (symbol: `${string}-${string}`, options?: { region: "eu" | "us" }) => ({
    url: `wss://${options?.region ?? "eu"}.acme.example/book`,
    subscribe: [JSON.stringify({ subscribe: symbol })],
    ping: "ping",
    parse(text): Frame[] {
      const message = JSON.parse(text) as Update | Reply;
      if (!message.bids) {
        if (message.error) throw new BookError("rejected", message.error);
        return [];
      }
      const { full, id: seq, after: prevSeq, time: ts, bids, asks } = message;
      return [{ kind: full ? "snapshot" : "delta", seq, prevSeq, ts, bids, asks }];
    },
  }),
  sequence: (previous, delta) => (delta.prevSeq === previous ? "apply" : "gap"),
});
