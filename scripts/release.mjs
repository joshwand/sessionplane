#!/usr/bin/env node
// Bumps the version in the root and extension package.json files, commits,
// tags vX.Y.Z, and pushes the commit and tag to origin.
// Usage: node scripts/release.mjs <patch|minor|major>

import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const REPO_ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const VERSIONED_MANIFESTS = ["package.json", "packages/extension/package.json"];
const REMOTE = "origin";
// Backlog task files are edited constantly and are not part of a release commit.
const CLEANLINESS_EXCLUDES = [":(exclude).backlog", ":(exclude)_memory"];
const BUMP_KINDS = ["patch", "minor", "major"];

function git(...args) {
  return execFileSync("git", args, { cwd: REPO_ROOT, encoding: "utf8" }).trim();
}

function pnpm(...args) {
  execFileSync("pnpm", args, { cwd: REPO_ROOT, stdio: "inherit" });
}

function assertCleanWorkingTree() {
  if (git("status", "--porcelain", "--", ".", ...CLEANLINESS_EXCLUDES) !== "") {
    console.error(
      `Working tree is not clean (ignoring ${CLEANLINESS_EXCLUDES.join(", ")}); commit or stash changes first.`,
    );
    process.exit(1);
  }
}

const kind = process.argv[2];
if (!BUMP_KINDS.includes(kind)) {
  console.error(`Usage: node scripts/release.mjs <${BUMP_KINDS.join("|")}>`);
  process.exit(1);
}

assertCleanWorkingTree();

const manifests = VERSIONED_MANIFESTS.map((rel) => {
  const path = join(REPO_ROOT, rel);
  return { rel, path, json: JSON.parse(readFileSync(path, "utf8")) };
});

const versions = new Set(manifests.map((m) => m.json.version));
if (versions.size !== 1) {
  console.error(`Version mismatch across manifests: ${[...versions].join(", ")}`);
  process.exit(1);
}

const [major, minor, patch] = [...versions][0].split(".").map(Number);
const next =
  kind === "major" ? `${major + 1}.0.0` :
  kind === "minor" ? `${major}.${minor + 1}.0` :
  `${major}.${minor}.${patch + 1}`;
const tag = `v${next}`;

if (git("tag", "--list", tag) !== "") {
  console.error(`Tag ${tag} already exists.`);
  process.exit(1);
}

// Every check must pass before this command changes manifests, creates a
// release commit or tag, or pushes anything. Check cleanliness again because
// a verification command that writes tracked release files must not be
// incorporated into the release commit.
pnpm("typecheck");
pnpm("build");
pnpm("test");
assertCleanWorkingTree();

for (const m of manifests) {
  m.json.version = next;
  writeFileSync(m.path, JSON.stringify(m.json, null, 2) + "\n");
}

git("add", ...VERSIONED_MANIFESTS);
git("commit", "-m", tag);
git("tag", tag);
git("push", REMOTE, "HEAD");
git("push", REMOTE, tag);

console.log(`Released ${tag}`);
