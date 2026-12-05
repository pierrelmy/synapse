import { useCallback, useEffect, useRef, useState } from "react";
import { PptxRenderer } from "pptx-browser";
import { checkOfficeArchive } from "./archive";
import { LoadingPreview } from "./AttachmentPreview";
import { PreviewError, readAttachment, type PreviewProps } from "./source";
import { usePreview } from "./usePreview";
import { usePreviewWidth } from "./usePreviewWidth";

const destroy = (renderer: PptxRenderer) => renderer.destroy();

export default function SlidesPreview({ source, fail }: PreviewProps) {
  const [slide, setSlide] = useState(0);
  const [ready, setReady] = useState(false);
  const { ref, width } = usePreviewWidth();
  const output = useRef<HTMLCanvasElement>(null);
  const load = useCallback(async (signal: AbortSignal) => {
    const bytes = await readAttachment(source, signal, 36);
    checkOfficeArchive(bytes);
    const renderer = new PptxRenderer();
    try {
      await renderer.load(bytes);
      if (renderer.slideCount === 0) throw new PreviewError("Cette présentation ne contient aucune diapositive.");
      return renderer;
    } catch (error) {
      renderer.destroy();
      throw error instanceof PreviewError ? error : new PreviewError("Cette présentation est illisible.");
    }
  }, [source]);
  const renderer = usePreview(load, fail, destroy);

  useEffect(() => {
    if (!renderer || width < 1) return;
    let active = true;
    const canvas = document.createElement("canvas");
    setReady(false);
    void renderer.renderSlide(slide, canvas, Math.min(1600, width * 2)).then(() => {
      const element = output.current;
      if (!active || !element) return;
      element.width = canvas.width;
      element.height = canvas.height;
      element.getContext("2d")?.drawImage(canvas, 0, 0);
      setReady(true);
    }).catch(() => {
      if (active) fail("Cette diapositive est illisible.");
    });
    return () => { active = false; };
  }, [renderer, slide, width, fail]);

  return (
    <>
      {renderer && <div className="preview-toolbar">
        <button className="button" type="button" disabled={slide === 0} onClick={() => setSlide(slide - 1)}>Précédente</button>
        <span>Diapositive {slide + 1} sur {renderer.slideCount}</span>
        <button className="button" type="button" disabled={slide + 1 === renderer.slideCount}
          onClick={() => setSlide(slide + 1)}>Suivante</button>
      </div>}
      <div className="preview-slides" ref={ref}>
        {!ready && <LoadingPreview />}
        <canvas ref={output} hidden={!ready} aria-label={`Diapositive ${slide + 1}`} role="img" />
      </div>
    </>
  );
}
