import { documents } from "../../../api/documents";

const chunkBytes = 4 * 1024 * 1024;

export function extensionOf(name: string) {
  const dot = name.lastIndexOf(".");
  return dot < 0 ? "" : name.slice(dot + 1).toLowerCase();
}

export function attachmentSource(projectId: string, id: string) {
  return {
    mediaUrl: `synapse-media://localhost/${encodeURIComponent(projectId)}/${encodeURIComponent(id)}`,
    size: () => documents.size(projectId, id),
    async read(offset: number, length: number, signal: AbortSignal) {
      signal.throwIfAborted();
      if (length <= chunkBytes) {
        const bytes = await documents.bytes(projectId, id, offset, length);
        signal.throwIfAborted();
        return bytes;
      }
      const output = new Uint8Array(length);
      for (let start = 0; start < length; start += chunkBytes) {
        const bytes = await documents.bytes(projectId, id, offset + start, Math.min(chunkBytes, length - start));
        signal.throwIfAborted();
        output.set(bytes, start);
      }
      return output;
    },
  };
}

export type PreviewSource = ReturnType<typeof attachmentSource>;
export class PreviewError extends Error {}
export type PreviewProps = {
  source: PreviewSource;
  extension: string;
  name: string;
  fail: (message?: string) => void;
};

export async function readAttachment(source: PreviewSource, signal: AbortSignal, limitMiB = 100) {
  const size = await source.size();
  if (size > limitMiB * 1024 * 1024) {
    throw new PreviewError(`Cette visionneuse accepte les fichiers de ${limitMiB} Mio au maximum.`);
  }
  return source.read(0, size, signal);
}

export function decodeText(bytes: Uint8Array) {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder("utf-16le").decode(bytes);
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder("utf-16be").decode(bytes);
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder("windows-1252").decode(bytes);
  }
}
