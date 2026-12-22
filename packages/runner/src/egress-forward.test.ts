import { describe, expect, it } from "vitest";
import { absoluteUrl, forwardedHeaders } from "./egress-forward.ts";

describe("absoluteUrl", () => {
  it("accepts an absolute-form http target only", () => {
    expect(absoluteUrl("http://cdn.example.com/a.css")?.href).toBe("http://cdn.example.com/a.css");
    expect(absoluteUrl("/relative")).toBeNull();
    expect(absoluteUrl("https://cdn.example.com/")).toBeNull();
    expect(absoluteUrl("ftp://cdn.example.com/")).toBeNull();
    expect(absoluteUrl("")).toBeNull();
  });
});

describe("forwardedHeaders", () => {
  it("drops connection-level headers and the host, and joins repeated values", () => {
    expect(
      forwardedHeaders({
        host: "cdn.example.com",
        accept: "text/css",
        "accept-encoding": "gzip",
        connection: "keep-alive",
        "proxy-connection": "keep-alive",
        "proxy-authorization": "x",
        "x-many": ["a", "b"],
      }),
    ).toEqual({ accept: "text/css", "accept-encoding": "gzip", "x-many": "a, b" });
  });
});
