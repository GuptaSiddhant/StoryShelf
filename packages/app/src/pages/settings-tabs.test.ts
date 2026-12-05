import { describe, expect, it } from "vitest";
import { sectionsOf, settingsHref } from "./settings-tabs.ts";

describe("settings tabs", () => {
  it("sends each moved section's saves to its new tab, with its anchor", () => {
    expect(settingsHref("p", "ai")).toBe("/projects/p/settings/general#ai");
    expect(settingsHref("p", "webhooks")).toBe("/projects/p/settings/review#webhooks");
    expect(settingsHref("p", "design")).toBe("/projects/p/settings/design#design");
    expect(settingsHref("p", "tokens")).toBe("/projects/p/settings/access#tokens");
  });

  it("stacks the moved sections beside their neighbours", () => {
    expect(sectionsOf("general")).toEqual(["general", "links", "ai"]);
    expect(sectionsOf("review")).toEqual(["review", "owners", "notifications", "git", "webhooks"]);
    expect(sectionsOf("access")).toEqual(["members", "tokens"]);
    expect(sectionsOf("design")).toEqual(["design"]);
  });
});
