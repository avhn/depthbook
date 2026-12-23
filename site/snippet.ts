/** What the visitor has picked. */
export interface Choice {
  /** Name of the exchange. The simulated market without one. */
  readonly exchange?: string | undefined;
  readonly symbol: string;
  readonly grouping?: string | undefined;
}

/** The smallest file that shows the book on the page. A test compiles it for every exchange. */
export function snippet({ exchange, symbol, grouping }: Choice) {
  const name = exchange?.toLowerCase();
  const source = name
    ? `import { ${name} } from "depthbook/${name}";`
    : `import { createMockFeed } from "depthbook/testing";`;
  const market = name ? `{ adapter: ${name}, symbol: ${JSON.stringify(symbol)} }` : "feed.options";
  return `${source}
import {
  createLadderFormat,
  OrderBookLadder,
  useOrderBook,
} from "depthbook/react";
import "depthbook/react/styles.css";
${name ? "" : "\nconst feed = createMockFeed();\n"}
export function Market() {
  const view = useOrderBook(
    ${market},
    { levels: 50${grouping ? `, grouping: "${grouping}"` : ""} },
  );
  const format = createLadderFormat(view);
  return <OrderBookLadder view={view} {...format} />;
}
`;
}
