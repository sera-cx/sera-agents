// Builds llms-full.txt: the agent-readable bundle served at
// https://agents.sera.cx/llms-full.txt. It concatenates the Sera Protocol
// skill and the references an agent needs to build on Sera, so one fetch gives
// an agent the whole set. The skill files are the source of truth; edit them,
// then run `npm run build:llms`. `npm test` fails if this file is stale.
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";

const root = new URL("../", import.meta.url);
const skill = "skills/sera-protocol/";
const raw = "https://raw.githubusercontent.com/sera-cx/sera-agents/main/";

export const SOURCES = [
  `${skill}SKILL.md`,
  `${skill}references/spendable.md`,
  `${skill}references/convertible.md`,
  `${skill}references/transferable.md`,
  `${skill}references/api-reference.md`,
  `${skill}references/mcp-server.md`,
  `${skill}references/sera-pay.md`,
];

const stripFrontMatter = (text) => text.replace(/^---\n[\s\S]*?\n---\n+/, "");

export const buildLlmsFull = async () => {
  const parts = [
    "# Sera for Agents: full reference\n",
    "> Generated from the sera-protocol skill in sera-cx/sera-agents. Start with the capability (spendable, convertible, transferable) that matches what you are building. Use an external signer, never ask for private keys, and get explicit user confirmation before anything that moves value.\n",
  ];
  for (const path of SOURCES) {
    const text = await readFile(new URL(path, root), "utf8");
    parts.push(`\n---\n\nSource: ${raw}${path}\n\n${stripFrontMatter(text).trim()}\n`);
  }
  return parts.join("\n");
};

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  await writeFile(new URL("llms-full.txt", root), await buildLlmsFull());
  console.log("wrote llms-full.txt");
}
