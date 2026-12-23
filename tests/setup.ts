import { GlobalRegistrator } from "@happy-dom/global-registrator";
GlobalRegistrator.register();

// Nothing is laid out here, and an element without any height is what a hidden one looks like.
Object.defineProperty(HTMLElement.prototype, "clientHeight", {
  get(this: HTMLElement) {
    return this.style.display === "none" ? 0 : parseFloat(this.style.height) || 0;
  },
});
