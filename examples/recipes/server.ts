import { createServer } from "node:http";
import { createOrderBook, type OrderBookOptions } from "depthbook";

/** Answers every request from the same book, which opens and closes together with the server. */
export function serve(market: OrderBookOptions, port: number) {
  const book = createOrderBook(market);
  book.on("error", (error) => console.warn(error.message));
  const server = createServer((_request, response) => {
    const isLive = book.getSnapshot().status.state === "live";
    response.writeHead(isLive ? 200 : 503, { "Content-Type": "application/json" });
    response.end(JSON.stringify(isLive ? book.getView({ levels: 10 }) : { error: "Not in sync" }));
  });
  return server.on("listening", book.start).on("close", book.close).listen(port);
}
