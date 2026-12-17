#!/usr/bin/env -S npx tsx
// stdio MCP server for the starter-app setup tools. The same TOOLS array can
// be registered on mcp.sera.cx (sera-account-mcp) so the in-app assistant
// gets them next to the account tools.
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StdioServerTransport } from "@modelcontextprotocol/sdk/server/stdio.js";
import { TOOLS } from "./tools";

const server = new McpServer({ name: "sera-apps", version: "0.1.0" });
// registerTool's generics hit TS2589 with zod shapes; zod still validates at runtime.
const register = (server.registerTool as (...a: unknown[]) => void).bind(server);
for (const t of TOOLS) {
  register(
    t.name,
    {
      title: t.title,
      description: t.description,
      inputSchema: t.shape,
      annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
    },
    async (args: never) => {
      try {
        const out = await t.run(args ?? ({} as never));
        return { content: [{ type: "text", text: JSON.stringify(out, null, 2) }] };
      } catch (e) {
        return {
          isError: true,
          content: [{ type: "text", text: e instanceof Error ? e.message : String(e) }],
        };
      }
    },
  );
}
await server.connect(new StdioServerTransport());
