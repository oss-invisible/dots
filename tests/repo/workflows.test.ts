/**
 * What every workflow of this repository holds to:
 * - an action or a reusable workflow from outside the repository is named by its full commit sha, with its version or
 *   branch in a comment, so what runs is what was read;
 * - no workflow starts on a date;
 * - a job runs only on a standard runner of GitHub.
 *
 * The files are read line by line (the root package has no YAML library), and a line these rules cannot read is
 * refused rather than let through.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";

const workflows = resolve(fileURLToPath(new URL(".", import.meta.url)), "../../.github/workflows");

const RUNNERS = new Set([
  "ubuntu-latest",
  "ubuntu-24.04",
  "ubuntu-22.04",
  "ubuntu-24.04-arm",
  "windows-latest",
  "windows-2025",
  "windows-2022",
  "windows-11-arm",
]);

/** A path of this repository, or owner/name[/path]@<40 hex> followed by "# <version or branch>". */
const PINNED = /^(\.\/\S+|[\w.-]+(\/[\w.-]+)+@[0-9a-f]{40} # \S+)$/;

/** Every value the lines give a matrix key, as a list or as one value of an include entry. */
function matrixValues(lines: string[], key: string): string[] {
  const entry = new RegExp(`^\\s*(?:- )?${key}:\\s*(\\[[^\\]]*\\]|[^\\s#\\[{$]+)\\s*(?:#.*)?$`);
  return lines.flatMap((line) => {
    const value = entry.exec(line)?.[1];
    if (value === undefined) return [];
    return value
      .replace(/^\[|\]$/g, "")
      .split(",")
      .map((item) => item.trim().replace(/^["']|["']$/g, ""));
  });
}

/** One sentence for each line of a workflow that breaks a rule. */
function refusals(name: string, text: string): string[] {
  const lines = text.split(/\r?\n/);
  const found: string[] = [];
  lines.forEach((raw, index) => {
    const line = raw.trim();
    const at = `${name}:${index + 1}`;
    if (line.startsWith("#")) return;
    const uses = /^(?:- )?uses:\s*(.*)$/.exec(line)?.[1];
    if (uses !== undefined && !PINNED.test(uses)) found.push(`${at}: not named by a full sha and its version: ${uses}`);
    if (/^(?:- )?(?:schedule|cron):/.test(line) || /^on:.*\bschedule\b/.test(line))
      found.push(`${at}: a workflow starts on a date`);
    const runner = /^runs-on:\s*(.*?)\s*(?:#.*)?$/.exec(line)?.[1];
    if (runner !== undefined) {
      const key = /^\$\{\{\s*matrix\.([\w-]+)\s*\}\}$/.exec(runner)?.[1];
      const labels = key === undefined ? [runner] : matrixValues(lines, key);
      if (labels.length === 0 || !labels.every((label) => RUNNERS.has(label)))
        found.push(`${at}: not a standard runner of GitHub: ${runner}`);
    }
  });
  return found;
}

const files = readdirSync(workflows).filter((file) => /\.ya?ml$/.test(file));

describe("the workflows", () => {
  it("are read", () => {
    expect(files).toContain("tests.yml");
  });

  it.each(files)("%s names its actions by sha, never runs on a date and uses standard runners", (file) => {
    expect(refusals(file, readFileSync(join(workflows, file), "utf8"))).toEqual([]);
  });

  const SHA = "11d5960a326750d5838078e36cf38b85af677262";

  it.each([
    ["a tag", "      - uses: actions/checkout@v4"],
    ["a short sha", "      - uses: actions/checkout@11d5960 # v4"],
    ["a sha without its version", `      - uses: actions/checkout@${SHA}`],
    ["a reusable workflow at a branch", "    uses: owner/name/.github/workflows/guard.yml@main"],
    ["a schedule", 'on:\n  schedule:\n    - cron: "17 */6 * * *"'],
    ["a schedule written on the line of `on`", "on: [push, schedule]"],
    ["a larger runner", "    runs-on: ubuntu-latest-16-cores"],
    ["a list of labels", "    runs-on: [self-hosted, linux]"],
    ["a matrix with a label outside the list", "        os: [ubuntu-latest, macos-latest]\n    runs-on: ${{ matrix.os }}"],
    [
      "a label an include entry adds",
      "        os: [ubuntu-latest]\n        include:\n          - os: macos-latest\n    runs-on: ${{ matrix.os }}",
    ],
    ["a runner it cannot read", "    runs-on: ${{ inputs.runner }}"],
  ])("refuses %s", (_what, text) => {
    expect(refusals("x.yml", text)).not.toEqual([]);
  });

  it("lets through a pinned action, a local one and a matrix of standard runners", () => {
    const text = [
      `      - uses: actions/checkout@${SHA} # v4.4.0`,
      "    uses: ./.github/workflows/noreply-identity.yml",
      "        os: [ubuntu-latest, windows-latest]",
      "    runs-on: ${{ matrix.os }}",
      "    runs-on: ubuntu-24.04 # a comment",
    ].join("\n");
    expect(refusals("x.yml", text)).toEqual([]);
  });
});
