import { unzipSync } from "fflate";
import { PreviewError } from "./source";

export function readArchive(bytes: Uint8Array, extract: (name: string) => boolean) {
  let count = 0;
  let expanded = 0;
  try {
    if (bytes[0] !== 0x50 || bytes[1] !== 0x4b) throw new Error();
    return unzipSync(bytes, { filter: (entry) => {
      count++;
      expanded += entry.originalSize;
      if (count > 4096 || expanded > 160 * 1024 * 1024) {
        throw new PreviewError("Le contenu décompressé est trop volumineux pour l’aperçu.");
      }
      return extract(entry.name);
    } });
  } catch (error) {
    if (error instanceof PreviewError) throw error;
    throw new PreviewError("Ce fichier est incomplet ou son format est illisible.");
  }
}

export function checkOfficeArchive(bytes: Uint8Array) {
  const entries = readArchive(bytes, (name) => name === "[Content_Types].xml");
  if (!entries["[Content_Types].xml"]) throw new PreviewError("Ce fichier Office est illisible ou protégé.");
}
