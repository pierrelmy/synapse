import { useCallback, useState } from "react";
import { LoadingPreview, mediaKind } from "./AttachmentPreview";
import { PreviewError, readAttachment, type PreviewProps } from "./source";
import { usePreview } from "./usePreview";

const mime: Record<string, string> = {
  svg: "image/svg+xml", jpg: "image/jpeg", jpeg: "image/jpeg", tif: "image/tiff", tiff: "image/tiff",
  mp4: "video/mp4", webm: "video/webm", m4v: "video/mp4", mov: "video/quicktime",
  mp3: "audio/mpeg", wav: "audio/wav", m4a: "audio/mp4", aac: "audio/aac", flac: "audio/flac",
  ogg: "audio/ogg", oga: "audio/ogg", opus: "audio/ogg", aiff: "audio/aiff", aif: "audio/aiff",
};
const revoke = (url: string) => URL.revokeObjectURL(url);
const mediaError = "Cet appareil ne peut pas afficher ou lire le fichier. Essaie l’aperçu système.";

function ImagePreview({ source, extension, name, fail }: PreviewProps) {
  const [zoom, setZoom] = useState(false);
  const load = useCallback(async (signal: AbortSignal) => {
    const bytes = await readAttachment(source, signal, 40);
    return URL.createObjectURL(new Blob([bytes], { type: mime[extension] ?? `image/${extension}` }));
  }, [source, extension]);
  const url = usePreview(load, fail, revoke);
  if (!url) return <LoadingPreview />;
  return (
    <>
      <div className="preview-toolbar">
        <button className="button" type="button" aria-pressed={zoom} onClick={() => setZoom(!zoom)}>Taille réelle</button>
      </div>
      <div className="preview-image-scroll" tabIndex={0} aria-label={name}>
        <img className={zoom ? "preview-image preview-image-full" : "preview-image"}
          src={url} alt={name} onError={() => fail(mediaError)} />
      </div>
    </>
  );
}

function Player({ url, kind, name, onError }: {
  url: string; kind: "audio" | "video"; name: string; onError: () => void;
}) {
  return kind === "video"
    ? <video className="preview-video" src={url} aria-label={name} controls playsInline preload="metadata" onError={onError} />
    : <audio className="preview-audio" src={url} aria-label={name} controls preload="metadata" onError={onError} />;
}

function BufferedPlayer({ source, extension, name, fail, kind }: PreviewProps & { kind: "audio" | "video" }) {
  const load = useCallback(async (signal: AbortSignal) => {
    const size = await source.size();
    if (size > 24 * 1024 * 1024) throw new PreviewError("Essaie l’aperçu système pour lire ce fichier volumineux.");
    const bytes = await source.read(0, size, signal);
    return URL.createObjectURL(new Blob([bytes], { type: mime[extension] }));
  }, [source, extension]);
  const url = usePreview(load, fail, revoke);
  return url ? <Player url={url} kind={kind} name={name} onError={() => fail(mediaError)} /> : <LoadingPreview />;
}

export default function MediaPreview(props: PreviewProps) {
  const [buffered, setBuffered] = useState(false);
  const kind = mediaKind(props.extension);
  if (kind === "image") return <ImagePreview {...props} />;
  if (!kind) return null;
  return buffered ? <BufferedPlayer {...props} kind={kind} />
    : <Player url={props.source.mediaUrl} kind={kind} name={props.name} onError={() => setBuffered(true)} />;
}
