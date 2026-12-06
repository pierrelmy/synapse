export default {
  branches: ["main"],
  tagFormat: "v${version}",
  plugins: [
    ["@semantic-release/commit-analyzer", { preset: "conventionalcommits" }],
    ["@semantic-release/release-notes-generator", {
      preset: "conventionalcommits",
      writerOpts: {
        finalizeContext(context) {
          const titres = new Map([
            ["Features", "Nouveautés"],
            ["Bug Fixes", "Corrections"],
            ["Performance Improvements", "Améliorations des performances"],
            ["Reverts", "Annulations"],
            ["BREAKING CHANGES", "Changements incompatibles"],
          ]);

          const traduire = (groupe) => ({
            ...groupe,
            title: titres.get(groupe.title) ?? groupe.title,
          });

          return {
            ...context,
            commitGroups: context.commitGroups.map(traduire),
            noteGroups: context.noteGroups.map(traduire),
          };
        },
      },
    }],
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
