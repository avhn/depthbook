import { useState } from "react";
import { groupingSteps, type OrderBook } from "depthbook";
import { useOrderBook } from "depthbook/react";

/** A menu of price steps for the market of this book. Another market needs another `key`. */
export function GroupingSelect({
  book,
  value,
  onChange,
}: {
  book: OrderBook;
  value: string | undefined;
  onChange: (grouping: string | undefined) => void;
}) {
  const latest = useOrderBook(book, { levels: 500 }, groupingSteps);
  // Keep the first ones, so an option does not vanish while somebody chooses.
  const [steps, setSteps] = useState(latest);
  if (!steps.length && latest.length) setSteps(latest);
  return (
    <select value={value ?? ""} onChange={(event) => onChange(event.target.value || undefined)}>
      <option value="">None</option>
      {steps.map((step) => (
        <option key={step}>{step}</option>
      ))}
    </select>
  );
}
