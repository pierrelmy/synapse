export default {
  branches: ["main"],
  tagFormat: "v${version}",
  plugins: [
    ["@semantic-release/commit-analyzer", { preset: "conventionalcommits" }],
    ["@semantic-release/release-notes-generator", { preset: "conventionalcommits" }],
    "./scripts/release/prepare.mjs",
    ["@semantic-release/github", {
      releaseNameTemplate: "Synapse <%= nextRelease.gitTag %>",
      successComment: false,
      releasedLabels: false,
      failComment: false,
      assets: [
        "release-out/*.dmg",
        "release-out/*.dmg.sha256",
        "release-out/*.app.tar.gz",
        "release-out/*.app.tar.gz.sig",
        "release-out/latest.json",
      ],
    }],
  ],
};
