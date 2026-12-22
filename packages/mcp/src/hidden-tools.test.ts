/**
 * MCP tools an instance does not offer (threat model 7.3). Hiding a tool from the list is not enough:
 * a client that knows its name must not be able to call it, and no hidden tool may reach the API.
 */
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { InMemoryTransport } from "@modelcontextprotocol/sdk/inMemory.js";
import { describe, expect, it, vi } from "vitest";
import type { InstanceCapabilities } from "./capabilities.ts";
import type { ApiClient } from "./client.ts";
import { createStoryShelfMcpServer } from "./server.ts";
import { ALL_TOOLS } from "./tools/index.ts";

const TESTING_TOOLS = ALL_TOOLS.filter((tool) => tool.routeClass === "testing");
const AI_TOOLS = ALL_TOOLS.filter((tool) => tool.requiresAi === true);

/** A client connected to a server for `capabilities`, and every API path it asks for. */
async function connect(
  capabilities: InstanceCapabilities,
): Promise<{ client: Client; asked: string[] }> {
  const asked: string[] = [];
  const answer = async (path: string): Promise<unknown> => {
    await Promise.resolve();
    asked.push(path);
    return [];
  };
  const api: ApiClient = {
    defaultSlug: "web",
    get: vi.fn(answer) as unknown as ApiClient["get"],
    post: vi.fn(answer) as unknown as ApiClient["post"],
  };
  const [clientSide, serverSide] = InMemoryTransport.createLinkedPair();
  await createStoryShelfMcpServer(api, capabilities).connect(serverSide);
  const client = new Client({ name: "test", version: "0.0.0" });
  await client.connect(clientSide);
  return { client, asked };
}

/** Arguments that satisfy any tool's input. */
function argumentsOf(tool: (typeof ALL_TOOLS)[number]): Record<string, unknown> {
  return Object.fromEntries(Object.keys(tool.input).map((key) => [key, "x"]));
}

describe("tools of a capability the instance lacks", () => {
  it("has testing and AI tools to hide", () => {
    expect(TESTING_TOOLS.length).toBeGreaterThan(2);
    expect(AI_TOOLS.length).toBeGreaterThan(1);
  });

  it("lists exactly the tools that need no testing when the instance has none", async () => {
    const { client } = await connect({ testing: false, ai: true });
    const { tools } = await client.listTools();
    expect(tools.map((tool) => tool.name).toSorted()).toEqual(
      ALL_TOOLS.filter((tool) => tool.routeClass !== "testing")
        .map((tool) => tool.name)
        .toSorted(),
    );
  });

  it.each(TESTING_TOOLS.map((tool) => [tool.name, tool] as const))(
    "refuses a call to %s by name without testing, and asks the API nothing",
    async (name, tool) => {
      const { client, asked } = await connect({ testing: false, ai: true });
      const result = await client.callTool({ name, arguments: argumentsOf(tool) });
      expect(result.isError).toBe(true);
      expect(JSON.stringify(result.content)).toContain("not found");
      expect(asked).toEqual([]);
    },
  );

  it.each(AI_TOOLS.map((tool) => [tool.name, tool] as const))(
    "refuses a call to %s by name without AI, and asks the API nothing",
    async (name, tool) => {
      const { client, asked } = await connect({ testing: true, ai: false });
      const result = await client.callTool({ name, arguments: argumentsOf(tool) });
      expect(result.isError).toBe(true);
      expect(asked).toEqual([]);
    },
  );
});
