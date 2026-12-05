import { useEffect, useRef, useState } from "react";
import DOMPurify from "dompurify";
import { renderAsync } from "docx-preview";
import { LoadingPreview } from "./AttachmentPreview";
import { checkOfficeArchive } from "./archive";
import { PreviewError, readAttachment, type PreviewProps } from "./source";

const wordLayout = `
  .docx-wrapper { padding: 0; background: transparent; }
  .docx-wrapper > section.docx {
    min-width: 0; width: 100%; box-sizing: border-box; color: #151515; background: white;
    margin: 0 auto 16px; padding: clamp(12px, 5%, 64px) !important; box-shadow: none;
  }
  .docx-wrapper > section.docx p { overflow-wrap: anywhere; }
  img, svg { max-width: 100%; height: auto; }
`;

export default function WordPreview({ source, fail }: PreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    const element = host.current;
    if (!element) return;
    const root = element.shadowRoot ?? element.attachShadow({ mode: "open" });
    void (async () => {
      const bytes = await readAttachment(source, controller.signal, 32);
      checkOfficeArchive(bytes);
      const content = document.createElement("div");
      const styles = document.createElement("div");
      await renderAsync(bytes, content, styles, {
        ignoreWidth: true,
        ignoreHeight: true,
        ignoreFonts: true,
        useBase64URL: true,
        renderAltChunks: false,
      });
      if (controller.signal.aborted) return;
      DOMPurify.sanitize(content, {
        IN_PLACE: true,
        USE_PROFILES: { html: true, svg: true },
        FORBID_TAGS: ["a", "form", "iframe", "style", "link", "object", "embed"],
        FORBID_ATTR: ["srcset", "href", "xlink:href"],
      });
      for (const node of content.querySelectorAll<HTMLElement | SVGElement>("[style], [src]")) {
        const src = node.getAttribute("src");
        if (src && !/^data:image\/(?:png|jpe?g|gif|webp|bmp|tiff);base64,/i.test(src)) node.removeAttribute("src");
        const style = node.getAttribute("style");
        if (style) {
          node.removeAttribute("style");
          node.style.cssText = style;
        }
      }
      const sheet = new CSSStyleSheet();
      sheet.replaceSync(Array.from(styles.querySelectorAll("style"), (style) => style.textContent ?? "")
        .join("\n") + wordLayout);
      root.adoptedStyleSheets = [sheet];
      root.replaceChildren(content);
      setReady(true);
    })().catch((error: unknown) => {
      if (!controller.signal.aborted) fail(error instanceof PreviewError ? error.message : "Ce document Word est illisible.");
    });
    return () => {
      controller.abort();
      root.replaceChildren();
      root.adoptedStyleSheets = [];
    };
  }, [source, fail]);

  return <>{!ready && <LoadingPreview />}<div ref={host} className="preview-word" /></>;
}
