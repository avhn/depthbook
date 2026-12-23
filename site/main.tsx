import { createRoot } from "react-dom/client";
import "depthbook/react/styles.css";
import { Demo } from "./market.js";
import { Stress } from "./stress.js";

createRoot(document.getElementById("demo")!).render(
  <>
    <Demo />
    <Stress />
  </>,
);
