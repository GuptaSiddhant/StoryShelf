import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { shelfElementBase } from "./shelf-element.ts";

describe("shelfElementBase", () => {
  it("connects with a fresh signal and aborts it on disconnect", () => {
    const { window } = new JSDOM("<body></body>");
    const signals: AbortSignal[] = [];
    const Base = shelfElementBase(window as unknown as typeof globalThis);
    window.customElements.define(
      "shelf-probe",
      class extends Base {
        override connect(signal: AbortSignal): void {
          signals.push(signal);
          this.dataset["connected"] = String(signals.length);
        }
      },
    );
    const probe = window.document.createElement("shelf-probe");
    window.document.body.append(probe);
    window.document.body.prepend(probe);
    probe.remove();
    expect(probe.dataset["connected"]).toBe("2");
    expect(signals.every((signal) => signal.aborted)).toBe(true);
  });
});
