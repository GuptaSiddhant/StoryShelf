/**
 * The base every `shelf-*` light-DOM custom element shares (spike #1660). A subclass binds its
 * listeners in `connect(signal)`; the signal aborts when the element leaves the document, so no
 * listener outlives the element's place in it and a move (disconnect, connect) re-binds once.
 *
 * It is a factory over `win` because the browser gets it as source text next to the element that
 * uses it (`compareElementSource`), and a test defines it in a jsdom window: self-contained, no
 * module-level references.
 */
export function shelfElementBase(win: typeof globalThis): ShelfElementClass {
  abstract class ShelfElement extends win.HTMLElement {
    #abort: AbortController | null = null;

    connectedCallback(): void {
      this.#abort?.abort();
      this.#abort = new AbortController();
      this.connect(this.#abort.signal);
    }

    disconnectedCallback(): void {
      this.#abort?.abort();
      this.#abort = null;
    }

    abstract connect(signal: AbortSignal): void;
  }
  return ShelfElement;
}

/** A `shelf-*` element class: an `HTMLElement` whose subclass binds its listeners in `connect`. */
export type ShelfElementClass = abstract new () => HTMLElement & {
  connect(signal: AbortSignal): void;
};
