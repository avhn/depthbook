import { defineAdapter, type Frame } from "depthbook";

// Example wire format: snapshot|sequence|price|size or update|sequence|price|size.
export const quotes = defineAdapter({
  name: "One-sided sample",
  connect(symbol: "ABC-USD", options?: { region: "eu" | "us" }) {
    return {
      url: `wss://${options?.region ?? "eu"}.example.invalid/${symbol}`,
      parse(text): Frame[] {
        const fields = text.split("|");
        const [type, id, price, size] = fields;
        if (
          fields.length !== 4 ||
          !id ||
          !/^\d+$/.test(id) ||
          !price ||
          !size ||
          (type !== "snapshot" && type !== "update")
        )
          throw new Error("Invalid quote");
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
