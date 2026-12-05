declare module "pptx-browser" {
  export class PptxRenderer {
    readonly slideCount: number;
    load(source: Uint8Array): Promise<void>;
    renderSlide(index: number, canvas: HTMLCanvasElement, width?: number): Promise<HTMLCanvasElement>;
    destroy(): void;
  }
}
