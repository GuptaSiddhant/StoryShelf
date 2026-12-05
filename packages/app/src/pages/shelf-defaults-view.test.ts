import type { Project } from "@storyshelf/core/schema";
import { describe, expect, it } from "vitest";
import {
  DEFAULT_FIELDS,
  differingCounts,
  differsFromDefault,
  differsNote,
  formText,
  readFormValue,
} from "./shelf-defaults-view.ts";

const project = {
  pixelThreshold: 0.1,
  maxDiffRatio: 0.01,
  browser: "chromium",
  browsers: null,
  reviewApprovals: null,
  runA11y: true,
} as unknown as Project;

const field = (key: string) => DEFAULT_FIELDS.find((entry) => entry.key === key)!;

describe("shelf defaults view", () => {
  it("compares a project's value with a set default only", () => {
    expect(differsFromDefault(project, "pixelThreshold", {})).toBe(false);
    expect(differsFromDefault(project, "pixelThreshold", { pixelThreshold: 0.1 })).toBe(false);
    expect(differsFromDefault(project, "pixelThreshold", { pixelThreshold: 0.2 })).toBe(true);
    expect(differsFromDefault(project, "browsers", { browsers: ["chromium", "firefox"] })).toBe(
      true,
    );
    expect(differsFromDefault(project, "reviewApprovals", { reviewApprovals: 1 })).toBe(false);
    expect(differsFromDefault(project, "runA11y", { runA11y: false })).toBe(true);
  });

  it("counts the projects that differ, for set defaults only", () => {
    const other = { ...project, pixelThreshold: 0.3 } as Project;
    expect(differingCounts([project, other], { pixelThreshold: 0.3 })).toEqual({
      pixelThreshold: 1,
    });
  });

  it("words the note, empty when nothing differs", () => {
    expect(differsNote(project, "pixelThreshold", { pixelThreshold: 0.2 })).toBe(
      " Differs from the shelf default (0.2).",
    );
    expect(differsNote(project, "runA11y", { runA11y: false })).toContain("(Off)");
    expect(differsNote(project, "pixelThreshold", {})).toBe("");
  });

  it("reads form text into schema values, empty as not set", () => {
    expect(readFormValue(field("pixelThreshold"), "")).toBeUndefined();
    expect(readFormValue(field("pixelThreshold"), "0.2")).toBe(0.2);
    expect(readFormValue(field("pixelThreshold"), "abc")).toBe("abc");
    expect(readFormValue(field("runA11y"), "false")).toBe(false);
    expect(readFormValue(field("browsers"), "chromium\n firefox \n")).toEqual([
      "chromium",
      "firefox",
    ]);
    expect(readFormValue(field("viewports"), "phone 375x667\nbad")).toEqual([
      { name: "phone", width: 375, height: 667 },
      "bad",
    ]);
    expect(formText(field("viewports"), [{ name: "phone", width: 375, height: 667 }])).toBe(
      "phone 375x667",
    );
  });
});
