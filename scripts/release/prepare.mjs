import { execFileSync } from "node:child_process";
import { writeFileSync } from "node:fs";
import { join } from "node:path";

export function generateNotes() {
  if ((process.env.MACOS_SIGNING_MODE || "ad-hoc") === "ad-hoc") {
    return "DMG de test pour Mac Apple Silicon. Signature ad hoc, sans notarisation Apple.";
  }
  return "DMG pour Mac Apple Silicon, signé avec Developer ID et notarisé par Apple.";
}

export function prepare(_options, { cwd, nextRelease }) {
  const { version, gitHead, notes } = nextRelease;
  execFileSync("bash", ["scripts/release/build-macos.sh", version], { cwd, stdio: "inherit" });
  const output = join(cwd, "release-out");
  writeFileSync(join(output, "notes.md"), notes);
  writeFileSync(join(output, "commit.txt"), `${gitHead}\n`);
  writeFileSync(join(output, "version.txt"), `${version}\n`);
}
