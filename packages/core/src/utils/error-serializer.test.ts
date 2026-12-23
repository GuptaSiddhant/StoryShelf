import { describe, expect, it } from "vitest";
import { redactedError } from "./error-serializer.ts";
import { HttpError } from "./http.ts";

const MARK = "SENTINEL";

/** The serialized error as the log line would hold it. */
const line = (error: unknown): string => JSON.stringify(redactedError(error));

function invalidUrl(input: string): unknown {
  try {
    return new URL(input);
  } catch (error) {
    return error;
  }
}

describe("redactedError", () => {
  it("keeps the type, message, stack and ordinary fields", () => {
    const error = Object.assign(new TypeError("connect failed"), { code: "ECONNREFUSED", port: 5 });
    expect(redactedError(error)).toMatchObject({
      type: "TypeError",
      message: "connect failed",
      stack: expect.stringContaining("TypeError: connect failed"),
      code: "ECONNREFUSED",
      port: 5,
    });
  });

  it.each([
    ["the message", new Error(`token=${MARK}`)],
    ["the cause", new Error("outer", { cause: new Error(`token=${MARK}`) })],
    ["an HTTP error's body", new HttpError(401, `{"token":"${MARK}"}`)],
    ["aggregated errors", new AggregateError([new Error(`postgres://u:${MARK}@h/db`)], "all")],
    ["an invalid URL's input", invalidUrl(`postgres://u:${MARK}@h:port/${MARK}`)],
    [
      "nested request headers",
      Object.assign(new Error("x"), { config: { headers: { Authorization: MARK } } }),
    ],
    ["a list", Object.assign(new Error("x"), { details: [`password=${MARK}`] })],
  ])("redacts %s", (_label, error) => {
    expect(line(error)).not.toContain(MARK);
  });

  it("serializes a cycle and a deep chain without failing", () => {
    const cyclic: Record<string, unknown> = { name: "a" };
    cyclic["self"] = cyclic;
    let deep: Record<string, unknown> = {};
    for (let level = 0; level < 50; level += 1) deep = { deep };
    expect(line(Object.assign(new Error("x"), { cyclic, deep }))).toContain("[truncated]");
  });

  it("passes a thrown string through, redacted", () => {
    expect(redactedError(`token=${MARK}`)).toBe("token=[redacted]");
  });
});
