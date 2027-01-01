import { describe, expect, it } from "vitest";
import { linkedStory, managerSearch } from "./story-link.ts";

const at = (query: string): string => `https://shelf.example.com/x/${query}`;

describe("linkedStory", () => {
  it.each([
    ["?path=/story/a--b", { storyId: "a--b", viewMode: undefined }],
    ["?path=%2Fdocs%2Fa--docs", { storyId: "a--docs", viewMode: "docs" }],
    ["?storyId=a--b", { storyId: "a--b", viewMode: undefined }],
    ["?storyId=a--b&viewMode=docs", { storyId: "a--b", viewMode: "docs" }],
    ["?id=a--b", { storyId: "a--b", viewMode: undefined }],
    ["?storyId=a--b&path=/story/c--d", { storyId: "a--b", viewMode: undefined }],
    ["?id=a--b&path=/story/c--d", { storyId: "c--d", viewMode: undefined }],
  ])("reads the story of %s", (query, story) => {
    expect(linkedStory(at(query))).toEqual(story);
  });

  it.each([
    "",
    "?path=",
    "?path=/settings/about",
    "?path=//evil.example/story/a",
    "?path=/story/../../x",
    "?path=/story/a%22onload",
    "?storyId=%20",
    "?storyId=a%0D%0Ab",
    "?storyId=javascript:x",
  ])("names no story for %j", (query) => {
    expect(linkedStory(at(query))).toBeNull();
  });
});

describe("managerSearch", () => {
  it.each([
    ["?storyId=a--b", "?path=%2Fstory%2Fa--b"],
    ["?id=a--b", "?path=%2Fstory%2Fa--b"],
    ["?storyId=a--b&viewMode=docs", "?path=%2Fdocs%2Fa--b"],
    ["?storyId=a--b&path=/story/c--d", "?path=%2Fstory%2Fa--b"],
    ["?globals=theme:dark&storyId=a--b", "?path=%2Fstory%2Fa--b&globals=theme%3Adark"],
  ])("maps %s to the manager's path", (query, search) => {
    expect(managerSearch(at(query))).toBe(search);
    // The result is final: mapping it again would loop a redirect.
    expect(managerSearch(at(search))).toBeUndefined();
  });

  it.each(["", "?path=/story/a--b", "?path=/story/a--b&id=c--d", "?x=1", "?storyId=%3Cb%3E"])(
    "leaves %j alone",
    (query) => {
      expect(managerSearch(at(query))).toBeUndefined();
    },
  );
});
