import { useCallback, useMemo, useState } from "react";
import { Document, Page, pdfjs } from "react-pdf";
import pdfWorker from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?url";
import "react-pdf/dist/Page/TextLayer.css";
import { LoadingPreview } from "./AttachmentPreview";
import { PreviewError, type PreviewProps } from "./source";
import { usePreview } from "./usePreview";
import { usePreviewWidth } from "./usePreviewWidth";

pdfjs.GlobalWorkerOptions.workerSrc = pdfWorker;

const rangeChunkSize = 128 * 1024;
const options = {
  rangeChunkSize,
  disableStream: true,
  disableAutoFetch: true,
  isEvalSupported: false,
  useWasm: false,
  cMapUrl: "/pdf/cmaps/",
  standardFontDataUrl: "/pdf/standard_fonts/",
};
const release = (transport: pdfjs.PDFDataRangeTransport) => transport.abort();

export default function PdfPreview({ source, fail }: PreviewProps) {
  const [pages, setPages] = useState(0);
  const [page, setPage] = useState(1);
  const [zoom, setZoom] = useState(1);
  const [showText, setShowText] = useState(true);
  const { ref, width } = usePreviewWidth();

  const load = useCallback(async (signal: AbortSignal) => {
    const length = await source.size();
    if (length === 0) throw new PreviewError("Ce PDF est vide.");
    const initial = await source.read(0, Math.min(length, rangeChunkSize), signal);
    const ranges = new AbortController();
    const transport = new pdfjs.PDFDataRangeTransport(length, initial, false);
    transport.abort = () => ranges.abort();
    transport.requestDataRange = (begin, end) => {
      void source.read(begin, end - begin, ranges.signal).then((bytes) => {
        if (!ranges.signal.aborted) transport.onDataRange(begin, bytes);
      }).catch(() => {
        if (!ranges.signal.aborted) fail("Impossible de lire une partie du PDF.");
      });
    };
    return transport;
  }, [source, fail]);
  const transport = usePreview(load, fail, release);
  const file = useMemo(() => transport ? { range: transport } : undefined, [transport]);
  const pdfError = () => fail("Ce PDF est illisible ou utilise une fonction non prise en charge.");

  return (
    <>
      {pages > 0 && <div className="preview-toolbar">
        <button className="button" type="button" disabled={page === 1} onClick={() => setPage(page - 1)}>Précédent</button>
        <span>Page {page} sur {pages}</span>
        <button className="button" type="button" disabled={page === pages} onClick={() => setPage(page + 1)}>Suivant</button>
        <label>Zoom <select value={zoom} onChange={(event) => setZoom(Number(event.target.value))}>
          <option value={1}>Ajuster</option><option value={1.5}>150 %</option><option value={2}>200 %</option>
        </select></label>
      </div>}
      <div ref={ref} className="preview-page-scroll" tabIndex={0} aria-label="Pages PDF">
        {file ? (
          <Document file={file} options={options} loading={<LoadingPreview />} onLoadError={pdfError}
            onPassword={() => fail("Ce PDF est protégé par un mot de passe. Essaie l’aperçu système.")}
            onLoadSuccess={({ numPages }) => setPages(numPages)}>
            {width > 0 && <Page pageNumber={page} width={Math.floor(Math.min(width, 1100) * zoom)}
              devicePixelRatio={Math.min(window.devicePixelRatio, zoom > 1 ? 1.5 : 2)}
              renderAnnotationLayer={false} renderTextLayer={showText}
              onRenderError={pdfError} onGetTextError={() => setShowText(false)}
              loading={<LoadingPreview />} />}
          </Document>
        ) : <LoadingPreview />}
      </div>
    </>
  );
}
