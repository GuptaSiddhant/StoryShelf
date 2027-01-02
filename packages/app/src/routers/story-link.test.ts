import { describe, expect, it } from "vitest";
import { linkedStory, managerSearch, storyParams } from "./story-link.ts";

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
    "größe--default",
    "コンポーネント--default",
    "色・サイズ（大）--既定",
    "हिन्दी--मूल",
    "button-🎉--a·b",
    "👩‍💻--50€",
  ])("accepts %s, an id Storybook makes from a title", (storyId) => {
    const story = { storyId, viewMode: undefined };
    for (const query of [`?storyId=${encodeURIComponent(storyId)}`, `?path=/story/${storyId}`]) {
      expect(linkedStory(at(query))).toEqual(story);
    }
  });

  it.each([" ", "\u00A0", "\u3000", "\n", "\0", "\u0085", '"', "'", "`", "“", "’", "«", "<", ">"])(
    "refuses an id holding %j",
    (character) => {
      const id = encodeURIComponent(`ö${character}ö`);
      expect(linkedStory(at(`?storyId=${id}`))).toBeNull();
      expect(linkedStory(at(`?path=/story/${id}`))).toBeNull();
      expect(managerSearch(at(`?storyId=${id}`))).toBeUndefined();
    },
  );

  it.each(["\\", ":", "\u202E", "\u2028", "&", "=", "+", "|", "?", "#", "%"])(
    "refuses an id holding %j too",
    (character) => {
      const id = encodeURIComponent(`ö${character}ö`);
      expect(linkedStory(at(`?storyId=${id}`))).toBeNull();
    },
  );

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
    ["?storyId=größe--a", "?path=%2Fstory%2Fgr%C3%B6%C3%9Fe--a"],
    ["?storyId=色--a&viewMode=docs", "?path=%2Fdocs%2F%E8%89%B2--a"],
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

describe("storyParams", () => {
  it("keeps globals and args, and nothing else", () => {
    const query = "?args=on:!true&storyId=a--b&globals=theme:dark&embed=1&Globals=x";
    expect(storyParams(at(query))).toEqual([
      ["globals", "theme:dark"],
      ["args", "on:!true"],
    ]);
  });

  it("drops an empty or oversized value whole", () => {
    expect(storyParams(at(`?globals=&args=${"a".repeat(2049)}`))).toEqual([]);
    expect(storyParams(at(`?args=${"a".repeat(2048)}`))).toEqual([["args", "a".repeat(2048)]]);
  });
});
