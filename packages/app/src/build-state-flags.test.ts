import { expect, it } from "vitest";
import { buildStateFlags } from "./build-state-flags.ts";

it("takes testing from the instance and review from the project switch", () => {
  expect(buildStateFlags(true, { reviewEnabled: true })).toEqual({ testing: true, review: true });
  expect(buildStateFlags(false, { reviewEnabled: false })).toEqual({
    testing: false,
    review: false,
  });
});
