// llms.txt and llms-full.txt are what AI agents read to learn to build on
// Sera. These checks keep the generated bundle in sync with the skill files
// and keep the static image serving both.
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { buildLlmsFull } from "../scripts/build-llms-full.mjs";

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), "utf8");

test("llms-full.txt matches the skill sources (run npm run build:llms)", async () => {
  assert.equal(await read("llms-full.txt"), await buildLlmsFull());
});

test("llms.txt starts with an H1 and a summary line", async () => {
  const text = await read("llms.txt");
  assert.match(text, /^# .+\n\n> .+/);
});

test("llms.txt links each capability reference", async () => {
  const text = await read("llms.txt");
  for (const name of ["spendable", "convertible", "transferable"]) {
    assert.match(text, new RegExp(`references/${name}\\.md`));
  }
});

test("the static image serves llms.txt and llms-full.txt", async () => {
  const dockerfile = await read("Dockerfile");
  assert.match(dockerfile, /COPY llms\.txt /);
  assert.match(dockerfile, /COPY llms-full\.txt /);
});
