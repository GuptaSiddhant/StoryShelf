import { describe, expect, it } from "vitest";
import { deliveryFailureText } from "./delivery-error.ts";
import { HttpError } from "./http.ts";

describe("deliveryFailureText", () => {
  it("keeps only the status of an HTTP failure", () => {
    expect(deliveryFailureText(new HttpError(502, "upstream answer text"))).toBe("HTTP 502");
    expect(deliveryFailureText(new HttpError(422, ""))).toBe("HTTP 422");
  });

  it("keeps only the status of an HTTP failure stored as text", () => {
    expect(deliveryFailureText("HTTP 500: upstream answer text")).toBe("HTTP 500");
    expect(deliveryFailureText(new Error("HTTP 403: forbidden\nmore"))).toBe("HTTP 403");
  });

  it("keeps the message of any other failure", () => {
    expect(deliveryFailureText(new Error("connect timeout"))).toBe("connect timeout");
    expect(deliveryFailureText("not https")).toBe("not https");
    expect(deliveryFailureText("an HTTP 500: in the middle")).toBe("an HTTP 500: in the middle");
    expect(deliveryFailureText(42)).toBe("42");
  });
});
