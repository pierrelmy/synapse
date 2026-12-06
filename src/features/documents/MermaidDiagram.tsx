import { useEffect, useId, useState, type ComponentPropsWithoutRef } from "react";
import type { ExtraProps } from "react-markdown";

const fontFamily = "system-ui, sans-serif";

async function loadMermaid() {
  const { default: mermaid } = await import("mermaid");
  mermaid.initialize({
    startOnLoad: false,
    securityLevel: "strict",
    suppressErrorRendering: true,
    htmlLabels: false,
    secure: [...(mermaid.mermaidAPI.defaultConfig.secure ?? []), "htmlLabels", "dompurifyConfig"],
    theme: "neutral",
    fontFamily,
  });
  return mermaid;
}

let mermaidLoader: ReturnType<typeof loadMermaid> | undefined;

export function MarkdownCodeBlock({ node, ...props }: ComponentPropsWithoutRef<"pre"> & ExtraProps) {
  const code = node?.children[0];
  if (code?.type !== "element" || code.tagName !== "code"
    || !Array.isArray(code.properties.className) || !code.properties.className.includes("language-mermaid")) {
    return <pre {...props} />;
  }

  const source = code.children.map((child) => child.type === "text" ? child.value : "").join("");
  return <MermaidDiagram key={source} source={source} />;
}

type DiagramResult = { url: string; alt: string; width?: number };

function MermaidDiagram({ source }: { source: string }) {
  const id = `synapse-mermaid-${useId().replace(/[^a-zA-Z0-9_-]/g, "")}`;
  const [result, setResult] = useState<DiagramResult | "error">();

  useEffect(() => {
    let active = true;

    async function renderDiagram() {
      mermaidLoader ??= loadMermaid().catch((error: unknown) => {
        mermaidLoader = undefined;
        throw error;
      });
      const mermaid = await mermaidLoader;
      if (!active) return;

      // Mermaid measures its SVG in the DOM before it can return the image.
      const staging = document.createElement("div");
      staging.className = "mermaid-staging";
      staging.setAttribute("aria-hidden", "true");
      document.body.append(staging);
      try {
        const { svg } = await mermaid.render(id, source, staging);
        const image = new DOMParser().parseFromString(svg, "image/svg+xml").documentElement;
        if (image.localName !== "svg") throw new Error("SVG Mermaid invalide");
        const width = Number(image.getAttribute("viewBox")?.trim().split(/[\s,]+/)[2]);
        if (active) setResult({
          url: `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`,
          alt: image.querySelector("title")?.textContent?.trim() || "Diagramme Mermaid",
          width: Number.isFinite(width) && width > 0 ? Math.ceil(width) : undefined,
        });
      } finally {
        staging.remove();
      }
    }

    void renderDiagram().catch(() => { if (active) setResult("error"); });
    return () => { active = false; };
  }, [id, source]);

  if (result === "error") {
    return (
      <div className="mermaid-block">
        <p className="error-text" role="status">Impossible d’afficher ce diagramme Mermaid.</p>
        <pre><code className="language-mermaid">{source}</code></pre>
      </div>
    );
  }

  if (!result) return <p className="quiet-text" role="status">Chargement du diagramme…</p>;

  return (
    <div className="mermaid-block mermaid-scroll" role="region" aria-label={result.alt} tabIndex={0}>
      <img src={result.url} alt={result.alt} width={result.width} onError={() => setResult("error")} />
    </div>
  );
}
