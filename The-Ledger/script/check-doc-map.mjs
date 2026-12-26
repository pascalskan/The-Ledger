// Checks the files that tell an AI where to go: every path they name exists, every handoff is
// listed, and the files that must stay short are short. Run from the app folder:
//   node script/check-doc-map.mjs
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const app = join(dirname(fileURLToPath(import.meta.url)), "..");
const state = "docs/ai-context/CURRENT_DEVELOPMENT_STATE.md";
const maps = ["../CLAUDE.md", "CLAUDE.md", "client/CONTEXT.md", "server/CONTEXT.md", "docs/CONTEXT.md", state];
const maxLines = { "CLAUDE.md": 140, "client/CONTEXT.md": 60, "server/CONTEXT.md": 60, "docs/CONTEXT.md": 80, [state]: 60 };
const problems = [];

for (const map of maps) {
  const text = readFileSync(join(app, map), "utf8");
  const lines = text.trimEnd().split(/\r?\n/).length;
  if (lines > (maxLines[map] ?? 20)) problems.push(`${map}: ${lines} lines, the limit is ${maxLines[map] ?? 20}`);

  for (const [, name] of text.matchAll(/`([^`\s]+)`/g)) {
    // Only things written as a path: a folder, or a file with an extension. Patterns are skipped.
    if (/[<>*{}]/.test(name) || !/(\/$|\.(md|ts|tsx|mjs)$)/.test(name)) continue;
    // A path is written from the map's own folder, the app folder or, for documents, a docs/ folder.
    const bases = [dirname(join(app, map)), app, ...["docs", "docs/ai-context", "docs/handoffs"].map((dir) => join(app, dir))];
    if (!bases.some((base) => existsSync(join(base, name)))) problems.push(`${map}: \`${name}\` does not exist`);
  }
}

// A handoff is listed when docs/CONTEXT.md names the file, or its series as `prefix-*`.
const index = readFileSync(join(app, "docs/CONTEXT.md"), "utf8");
const series = [...index.matchAll(/`([a-z0-9-]+-)\*`/g)].map(([, prefix]) => prefix);
for (const file of readdirSync(join(app, "docs/handoffs")).filter((name) => name.endsWith(".md"))) {
  if (!index.includes(`\`${file}\``) && !series.some((prefix) => file.startsWith(prefix))) {
    problems.push(`docs/CONTEXT.md: handoff ${file} is not listed`);
  }
}

if (problems.length > 0) {
  console.error(problems.join("\n"));
  process.exit(1);
}
console.log("Doc map: every path exists, every handoff is listed, sizes are within limits.");
