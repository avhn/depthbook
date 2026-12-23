import { BookError, defineAdapter, type Frame } from "depthbook";

// The messages of this feed: snapshot|1|10.02|2, update|2|10.03|3, heartbeat, error|reason
export const quotes = defineAdapter({
  name: "Example",
  connect(symbol: "ABC-USD", options?: { region: "eu" | "us" }) {
    return {
      url: `wss://${options?.region ?? "eu"}.example.invalid/${symbol}`,
      parse(text): Frame[] {
        const [type, id = "", price = "", size = ""] = text.split("|");
        if (type === "heartbeat") return [];
        if (type === "error") throw new BookError("rejected", id);
        if ((type !== "snapshot" && type !== "update") || !/^\d+$/.test(id)) {
          throw new Error("Unexpected message");
        }
        return [
          {
            kind: type === "snapshot" ? "snapshot" : "delta",
            seq: Number(id),
            ts: Date.now(),
            bids: [[price, size]],
            asks: [],
          },
        ];
      },
    };
  },
  sequence: (previous, delta) => (delta.seq === previous + 1 ? "apply" : "gap"),
});
