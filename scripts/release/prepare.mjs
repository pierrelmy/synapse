import { execFileSync } from "node:child_process";
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

export function generateNotes() {
  if ((process.env.MACOS_SIGNING_MODE || "ad-hoc") === "ad-hoc") {
    return "DMG de test pour Mac Apple Silicon. Signature ad hoc, sans notarisation Apple.";
  }
  return "DMG pour Mac Apple Silicon, signé avec Developer ID et notarisé par Apple.";
}

export function prepare(_options, { cwd, nextRelease }) {
  const { version, gitHead, notes } = nextRelease;
  if (!process.env.TAURI_SIGNING_PRIVATE_KEY?.trim()) {
    throw new Error("La clé de signature de l’updater est manquante.");
  }
  execFileSync("bash", ["scripts/release/build-macos.sh", version], { cwd, stdio: "inherit" });
  const output = join(cwd, "release-out");
  const archive = `Synapse-${version}-macos-arm64.app.tar.gz`;
  const signature = readFileSync(join(output, `${archive}.sig`), "utf8").trim();
  const trustedComment = Buffer.from(signature, "base64").toString("utf8").split("\n")[2];
  if (!trustedComment?.split("\t").includes(`version:${version}`)) {
    throw new Error("La signature de l’archive ne correspond pas à la version du manifeste.");
  }
  const repository = process.env.GITHUB_REPOSITORY ?? "pierrelmy/synapse";
  const manifest = {
    version,
    pub_date: new Date().toISOString(),
    platforms: {
      "darwin-aarch64": {
        url: `https://github.com/${repository}/releases/download/v${version}/${archive}`,
        signature,
      },
    },
  };
  writeFileSync(join(output, "latest.json"), `${JSON.stringify(manifest, null, 2)}\n`);
  writeFileSync(join(output, "notes.md"), notes);
  writeFileSync(join(output, "commit.txt"), `${gitHead}\n`);
  writeFileSync(join(output, "version.txt"), `${version}\n`);
}
