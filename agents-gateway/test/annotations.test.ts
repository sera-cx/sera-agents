import { createServer } from "node:http";
import { afterEach, describe, expect, it } from "vitest";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { handleMcpRequest } from "../src/mcp.js";

// Connector directories (Claude, ChatGPT) reject servers whose tools lack a
// title and readOnlyHint/destructiveHint. Every gateway tool is read-only.
describe("tool annotations for connector directories", () => {
  const servers: ReturnType<typeof createServer>[] = [];

  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => new Promise<void>((r) => s.close(() => r()))));
  });

  it("gives all 17 tools a title and read-only, non-destructive hints", async () => {
    const handlers = {
      quote: async () => ({}),
      settle: async () => ({}),
      corridors: async () => ({}),
      rates: async () => ({}),
      proxy: async () => ({}),
    } as any;
    const server = createServer((req, res) => void handleMcpRequest(handlers, req, res));
    servers.push(server);
    await new Promise<void>((r) => server.listen(0, "127.0.0.1", r));
    const { port } = server.address() as { port: number };

    const transport = new StreamableHTTPClientTransport(new URL(`http://127.0.0.1:${port}/mcp`));
    const client = new Client({ name: "annotations-test", version: "1.0.0" });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools).toHaveLength(17);
      for (const t of tools) {
        expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
        expect(t.title, t.name).toBeTruthy();
        expect(t.annotations?.title, t.name).toBeTruthy();
        expect(t.annotations?.readOnlyHint, t.name).toBe(true);
        expect(t.annotations?.destructiveHint, t.name).toBe(false);
      }
    } finally {
      await transport.close();
      await client.close();
    }
  });
});
