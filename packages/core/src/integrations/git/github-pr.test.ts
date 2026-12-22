import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { publicNetworkForTests } from "../../test-helpers/index.ts";
import { mapState } from "./github-mapper.ts";
import { findPrNumber } from "./github-pr.ts";

function stubFetch(handler: () => Response | Promise<Response>): void {
  vi.stubGlobal(
    "fetch",
    vi.fn(async () => await handler()),
  );
}

function pullsResponse(pulls: unknown): Response {
  return Response.json(pulls);
}

let restoreNetwork: (() => void) | undefined;
beforeEach(() => {
  restoreNetwork = publicNetworkForTests();
});
afterEach(() => {
  restoreNetwork?.();
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("mapState", () => {
  it("maps the three check states to GitHub states", () => {
    expect(mapState("pending")).toBe("pending");
    expect(mapState("success")).toBe("success");
    expect(mapState("failure")).toBe("failure");
  });

  it("maps cancelled to error, the host's did-not-complete state", () => {
    expect(mapState("cancelled")).toBe("error");
  });
});

describe("findPrNumber", () => {
  const opts = { token: "ghp_test", owner: "acme", repo: "widgets", sha: "abc" };

  it("returns the first open associated PR number", async () => {
    stubFetch(() =>
      pullsResponse([
        { number: 41, state: "closed" },
        { number: 42, state: "open" },
        { number: 43, state: "open" },
      ]),
    );
    await expect(findPrNumber(opts)).resolves.toBe(42);
  });

  it("returns undefined when only a merged or closed PR is associated", async () => {
    stubFetch(() => pullsResponse([{ number: 41, state: "closed" }]));
    await expect(findPrNumber(opts)).resolves.toBeUndefined();
  });

  it("returns undefined when no PR is associated", async () => {
    stubFetch(() => pullsResponse([]));
    await expect(findPrNumber(opts)).resolves.toBeUndefined();
  });

  it("returns undefined when the API throws", async () => {
    stubFetch(() => new Response("boom", { status: 400 }));
    await expect(findPrNumber(opts)).resolves.toBeUndefined();
  });

  it("ignores non-numeric PR numbers", async () => {
    stubFetch(() => pullsResponse([{ number: "42", state: "open" }]));
    await expect(findPrNumber(opts)).resolves.toBeUndefined();
  });

  it("queries the commits pulls endpoint with auth", async () => {
    const fetchMock = vi.fn(async () => {
      await Promise.resolve();
      return pullsResponse([]);
    });
    vi.stubGlobal("fetch", fetchMock);
    await findPrNumber({ ...opts, sha: "abc123" });
    expect(fetchMock).toHaveBeenCalledOnce();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://api.github.com/repos/acme/widgets/commits/abc123/pulls");
    expect(init.headers).toMatchObject({ authorization: "Bearer ghp_test" });
  });
});
