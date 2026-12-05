import { useCallback, useEffect, useRef } from "react";
import {
  AmbientLight, Box3, Color, DirectionalLight, PerspectiveCamera, Scene, Vector3, WebGLRenderer,
} from "three";
import { OrbitControls } from "three/addons/controls/OrbitControls.js";
import { LoadingPreview } from "./AttachmentPreview";
import { loadScene, disposeScene } from "./modelSource";
import { readAttachment, type PreviewProps } from "./source";
import { usePreview } from "./usePreview";

export default function ModelPreview({ source, extension, name, fail }: PreviewProps) {
  const host = useRef<HTMLDivElement>(null);
  const modelControls = useRef<{ reset: () => void; zoom: (factor: number) => void }>(null);
  const load = useCallback(async (signal: AbortSignal) =>
    loadScene(await readAttachment(source, signal, 55), extension, name), [source, extension, name]);
  const model = usePreview(load, fail, disposeScene);

  useEffect(() => {
    const container = host.current;
    if (!model || !container) return;
    const bounds = new Box3().setFromObject(model.object);
    const size = bounds.getSize(new Vector3());
    const largest = Math.max(size.x, size.y, size.z);
    if (!Number.isFinite(largest) || largest <= 0) {
      fail("Ce modèle ne contient aucune géométrie visible.");
      return;
    }
    let renderer: WebGLRenderer;
    try {
      renderer = new WebGLRenderer({ antialias: true });
    } catch {
      fail("La visionneuse 3D requiert WebGL 2 sur cet appareil.");
      return;
    }

    const scene = new Scene();
    scene.background = new Color("#eef1f6");
    scene.add(model.object, new AmbientLight(0xffffff, 1.4));
    const key = new DirectionalLight(0xffffff, 2.3);
    key.position.set(3, 5, 4);
    scene.add(key);
    const center = bounds.getCenter(new Vector3());
    const camera = new PerspectiveCamera(42, 1, largest / 1000, largest * 100);
    const controls = new OrbitControls(camera, renderer.domElement);
    controls.target.copy(center);
    controls.minDistance = largest * 0.12;
    controls.maxDistance = largest * 20;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
    renderer.domElement.setAttribute("aria-label", `Aperçu 3D de ${name}`);
    renderer.domElement.setAttribute("role", "img");
    const render = () => renderer.render(scene, camera);
    const reset = () => {
      const facing = new Vector3(1, 0.7, 1).normalize();
      camera.position.copy(center).addScaledVector(facing, largest * (camera.aspect < 0.65 ? 3.7 : 2.6));
      controls.target.copy(center);
      controls.update();
      render();
    };
    modelControls.current = {
      reset,
      zoom: (factor) => {
        const distance = camera.position.distanceTo(controls.target);
        const next = Math.min(controls.maxDistance, Math.max(controls.minDistance, distance * factor));
        camera.position.lerpVectors(controls.target, camera.position, next / distance);
        controls.update();
      },
    };
    controls.addEventListener("change", render);
    container.append(renderer.domElement);
    const observer = new ResizeObserver(([entry]) => {
      const { width, height } = entry.contentRect;
      if (!width || !height) return;
      camera.aspect = width / height;
      camera.updateProjectionMatrix();
      renderer.setSize(width, height);
      render();
    });
    observer.observe(container);
    reset();
    return () => {
      modelControls.current = null;
      observer.disconnect();
      controls.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    };
  }, [model, name, fail]);

  return (
    <>
      {model && <div className="preview-toolbar">
        <button className="button" type="button" aria-label="Zoom arrière" onClick={() => modelControls.current?.zoom(1.25)}>−</button>
        <button className="button" type="button" aria-label="Zoom avant" onClick={() => modelControls.current?.zoom(0.8)}>+</button>
        <button className="button" type="button" onClick={() => modelControls.current?.reset()}>Recentrer</button>
      </div>}
      {!model && <LoadingPreview />}
      <div className="preview-model" hidden={!model} ref={host} />
    </>
  );
}
