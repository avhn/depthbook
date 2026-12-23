/** What the visitor has picked. */
export interface Choice {
  /** Name of the exchange. The simulated market without one. */
  readonly exchange?: string | undefined;
  readonly symbol: string;
  readonly grouping?: string | undefined;
  readonly isStacked?: boolean;
  /** Whether a price has been selected, which takes one more line. */
  readonly isSelecting?: boolean;
}

/** The smallest file that shows the book on the page. A test compiles it for every exchange. */
export function snippet({ exchange, symbol, grouping, isStacked, isSelecting }: Choice) {
  const name = exchange?.toLowerCase();
  const source = name
    ? `import { ${name} } from "depthbook/${name}";`
    : `import { createDemoMarket } from "depthbook/testing";`;
  const market = name ? `{ adapter: ${name}, symbol: ${JSON.stringify(symbol)} }` : "demo.options";
  const props = ["view={view}"];
  if (isStacked) props.push('layout="stacked"');
  if (isSelecting) props.push("onSelectLevel={console.log}");
  props.push("{...format}");
  const ladder =
    props.length === 2
      ? `<OrderBookLadder ${props.join(" ")} />`
      : `(\n    <OrderBookLadder\n      ${props.join("\n      ")}\n    />\n  )`;
  return `${source}
import {
  createLadderFormat,
  OrderBookLadder,
  useOrderBook,
} from "depthbook/react";
import "depthbook/react/styles.css";
${name ? "" : "\nconst demo = createDemoMarket();\n"}
export function Market() {
  const view = useOrderBook(
    ${market},
    { levels: 50${grouping ? `, grouping: "${grouping}"` : ""} },
  );
  const format = createLadderFormat(view);
  return ${ladder};
}
`;
}
