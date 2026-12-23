import { useState } from "react";
import type { OrderBook } from "depthbook";
import { OrderBookLadder, useOrderBook } from "depthbook/react";

/** A form for a price alert. Selecting a row in the ladder fills in its price. */
export function AlertForm({ book, onSave }: { book: OrderBook; onSave: (price: string) => void }) {
  const [price, setPrice] = useState("");
  return (
    <form
      onSubmit={(event) => {
        event.preventDefault();
        onSave(price);
      }}
    >
      <label>
        Tell me when the price reaches
        <input value={price} onChange={(event) => setPrice(event.target.value)} required />
      </label>
      <button>Save</button>
      <Prices book={book} onSelect={setPrice} />
    </form>
  );
}

function Prices({ book, onSelect }: { book: OrderBook; onSelect: (price: string) => void }) {
  const view = useOrderBook(book, { levels: 50 });
  return (
    <OrderBookLadder view={view} layout="stacked" onSelectLevel={({ price }) => onSelect(price)} />
  );
}
