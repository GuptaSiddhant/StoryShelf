import assert from "node:assert/strict";
import { describe, it } from "node:test";
import { assertSwitched, switchingOf } from "./switching.mjs";

const taken = (switched, sessionsEnded = {}) =>
  JSON.stringify({
    msg: "story switching: captures taken by switching inside a loaded page",
    switched,
    sessionsEnded,
  });
const confirmed = (renderedAgain) =>
  JSON.stringify({
    msg: "story switching: switched captures confirmed against their baselines",
    renderedAgain,
  });

describe("switchingOf", () => {
  it("sums the switched and re-rendered counts and the reasons sessions ended", () => {
    const lines = [taken(10, { head: 1 }), taken(5, { head: 1, fonts: 2 }), confirmed(3), "{}"];
    assert.deepEqual(switchingOf(lines), {
      switched: 15,
      renderedAgain: 3,
      sessionsEnded: { head: 2, fonts: 2 },
    });
  });

  it("reports zero when nothing switched", () => {
    assert.deepEqual(switchingOf(["{}"]), { switched: 0, renderedAgain: 0, sessionsEnded: {} });
  });
});

describe("assertSwitched", () => {
  it("fails an 'on' run that switched 0 captures", () => {
    assert.throws(() => assertSwitched(true, { switched: 0 }), /switched 0 captures/u);
    assert.throws(() => assertSwitched(true), /switched 0 captures/u);
  });

  it("passes an 'on' run that switched, and any 'off' run", () => {
    assert.doesNotThrow(() => assertSwitched(true, { switched: 317 }));
    assert.doesNotThrow(() => assertSwitched(false, { switched: 0 }));
  });
});
