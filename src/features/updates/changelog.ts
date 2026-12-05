const releasesEndpoint = "https://api.github.com/repos/pierrelmy/synapse/releases";
export const releasesPage = "https://github.com/pierrelmy/synapse/releases";
export const releasePage = (version: string) => `${releasesPage}/tag/v${encodeURIComponent(version)}`;

type Release = {
  tag_name: string;
  body: string | null;
  draft: boolean;
  prerelease: boolean;
};

export type ReleaseNotes = { version: string; body: string };

function compareVersions(a: string, b: string) {
  // This channel only publishes stable releases in the X.Y.Z format.
  const other = b.split(".");
  return a.split(".").reduce((order, part, index) => order || Number(part) - Number(other[index]), 0);
}

const stableVersion = /^v?((?:0|[1-9]\d*)\.(?:0|[1-9]\d*)\.(?:0|[1-9]\d*))$/;

export async function loadChangelog(current: string, available: string, signal: AbortSignal): Promise<ReleaseNotes[]> {
  const pageSize = 100;
  const releases = new Map<string, string>();
  for (let page = 1; ; page += 1) {
    const response = await fetch(`${releasesEndpoint}?per_page=${pageSize}&page=${page}`, {
      headers: { Accept: "application/vnd.github+json" },
      signal: AbortSignal.any([signal, AbortSignal.timeout(10_000)]),
    });
    if (!response.ok) throw new Error("Impossible de charger les notes de version.");
    const items: Release[] = await response.json();
    for (const item of items) {
      const version = stableVersion.exec(item.tag_name)?.[1];
      if (version && !item.draft && !item.prerelease &&
          compareVersions(version, current) > 0 && compareVersions(version, available) <= 0) {
        releases.set(version, item.body ?? "");
      }
    }
    if (items.length < pageSize) break;
  }
  return [...releases].sort(([a], [b]) => compareVersions(b, a)).map(([version, body]) => ({ version, body }));
}
