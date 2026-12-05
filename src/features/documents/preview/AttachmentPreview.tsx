import { Component, lazy, Suspense, useCallback, useMemo, useState, type ReactNode } from "react";
import { documents } from "../../../api/documents";
import { attachmentSource, extensionOf } from "./source";
import "./preview.css";

const MediaPreview = lazy(() => import("./MediaPreview"));
const TextPreview = lazy(() => import("./TextPreview"));
const SpreadsheetPreview = lazy(() => import("./SpreadsheetPreview"));
const PdfPreview = lazy(() => import("./PdfPreview"));
const WordPreview = lazy(() => import("./WordPreview"));
const SlidesPreview = lazy(() => import("./SlidesPreview"));
const ModelPreview = lazy(() => import("./ModelPreview"));
const image = new Set(["png", "webp", "gif", "svg", "jpg", "jpeg", "avif", "bmp", "tiff", "tif", "heic", "heif"]);
const video = new Set(["mp4", "webm", "m4v", "mov"]);
const audio = new Set(["mp3", "wav", "m4a", "aac", "flac", "ogg", "oga", "opus", "aiff", "aif"]);

export function mediaKind(extension: string) {
  if (image.has(extension)) return "image";
  if (video.has(extension)) return "video";
  if (audio.has(extension)) return "audio";
}

function viewerFor(extension: string) {
  if (mediaKind(extension)) return MediaPreview;
  if (["txt", "log", "sql", "json", "yml", "yaml", "md", "markdown"].includes(extension)) return TextPreview;
  if (["csv", "tsv", "xls", "xlsx", "ods"].includes(extension)) return SpreadsheetPreview;
  if (["gltf", "glb", "obj", "stl", "zip"].includes(extension)) return ModelPreview;
  if (extension === "pdf") return PdfPreview;
  if (extension === "docx") return WordPreview;
  if (extension === "pptx") return SlidesPreview;
}

export function LoadingPreview() {
  return <p className="quiet-text preview-status" role="status">Chargement de l’aperçu…</p>;
}

class PreviewBoundary extends Component<{ fail: () => void; children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() { return { failed: true }; }
  componentDidCatch() { this.props.fail(); }
  render() { return this.state.failed ? null : this.props.children; }
}

export function AttachmentPreview({ projectId, id, name, children }: {
  projectId: string; id: string; name: string; children: ReactNode;
}) {
  const extension = extensionOf(name);
  const Viewer = viewerFor(extension);
  const source = useMemo(() => attachmentSource(projectId, id), [projectId, id]);
  const [failure, setFailure] = useState("");
  const [nativeStatus, setNativeStatus] = useState<"idle" | "opening" | "error">("idle");
  const fail = useCallback((message?: string) => setFailure(message || "Impossible d’afficher l’aperçu de ce fichier."), []);
  const nativeAvailable = !["gltf", "glb", "obj", "stl", "zip"].includes(extension);

  async function openNative() {
    setNativeStatus("opening");
    try {
      await documents.preview(projectId, id);
      setNativeStatus("idle");
    } catch {
      setNativeStatus("error");
    }
  }

  return (
    <section className="attachment-preview" aria-label="Pièce jointe">
      <div className="preview-actions">
        {children}
        {nativeAvailable && <button className="button" type="button" disabled={nativeStatus === "opening"}
          onClick={() => void openNative()}>Aperçu système</button>}
      </div>
      {nativeStatus === "error" && <p className="error-text" role="status">L’aperçu système est indisponible pour ce fichier.</p>}
      <div className="preview-surface">
        {failure ? <p className="preview-status error-text" role="status">{failure}</p>
          : Viewer ? (
            <PreviewBoundary fail={fail}>
              <Suspense fallback={<LoadingPreview />}>
                <Viewer source={source} extension={extension} name={name} fail={fail} />
              </Suspense>
            </PreviewBoundary>
          ) : <p className="preview-status quiet-text">L’aperçu intégré est indisponible pour ce format.</p>}
      </div>
    </section>
  );
}
