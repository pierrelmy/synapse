import { BufferGeometry, LoadingManager, Mesh, MeshStandardMaterial, type Material, type Object3D, Texture } from "three";
import { GLTFLoader } from "three/addons/loaders/GLTFLoader.js";
import { MTLLoader } from "three/addons/loaders/MTLLoader.js";
import { OBJLoader } from "three/addons/loaders/OBJLoader.js";
import { STLLoader } from "three/addons/loaders/STLLoader.js";
import { readArchive } from "./archive";
import { extensionOf, PreviewError } from "./source";

const origin = "https://synapse-model.invalid/";
const formats = /\.(?:gltf|glb|obj|stl)$/i;
const resourceTypes: Record<string, string> = {
  png: "image/png", jpg: "image/jpeg", jpeg: "image/jpeg", webp: "image/webp",
  gif: "image/gif", avif: "image/avif", bmp: "image/bmp", bin: "application/octet-stream",
};
const geometryMaterial = () => new MeshStandardMaterial({ color: 0x718ab5, roughness: 0.75 });
const missing = "Une ressource du modèle manque. Joins le modèle et ses fichiers associés ensemble.";

type SceneFile = { object: Object3D; urls: Map<string, string> };

function archiveEntry(name: string) {
  return !name.endsWith("/") && name.split("/").every((part) =>
    part && ![".", "..", "__MACOSX", "__proto__", "constructor", "prototype"].includes(part))
    && !/[\\:\0]/.test(name);
}

function localEntry(url: string, base: string) {
  const resolved = new URL(url, base);
  if (!resolved.href.startsWith(origin)) throw new PreviewError("Le modèle référence une ressource externe.");
  return decodeURIComponent(resolved.pathname.slice(1));
}

export async function loadScene(bytes: Uint8Array<ArrayBuffer>, extension: string, name: string): Promise<SceneFile> {
  const resources = extension === "zip" ? readArchive(bytes, archiveEntry) : {};
  const modelFiles = extension === "zip" ? Object.keys(resources).filter((path) => formats.test(path)) : [name];
  if (modelFiles.length !== 1) throw new PreviewError("L’archive doit contenir un seul modèle GLB, glTF, OBJ ou STL.");
  const model = modelFiles[0];
  const kind = extensionOf(model);
  const data = extension === "zip" ? resources[model] : bytes;
  const urls = new Map<string, string>();
  const manager = new LoadingManager();
  let resourceError = false;
  manager.onError = () => { resourceError = true; };
  manager.setURLModifier((url) => {
    if (/^(data:|blob:)/i.test(url)) return url;
    const entry = localEntry(url, origin);
    const resource = resources[entry];
    if (!Object.prototype.hasOwnProperty.call(resources, entry) || !resource) {
      resourceError = true;
      throw new PreviewError(missing);
    }
    const cached = urls.get(entry);
    if (cached) return cached;
    const mime = resourceTypes[extensionOf(entry)] ?? "application/octet-stream";
    const blob = URL.createObjectURL(new Blob([new Uint8Array(resource)], { type: mime }));
    urls.set(entry, blob);
    return blob;
  });
  const base = new URL(".", origin + model.split("/").map(encodeURIComponent).join("/")).href;
  let object: Object3D | undefined;
  try {
    if (kind === "stl") {
      const geometry = new STLLoader(manager).parse(new Uint8Array(data).buffer);
      object = new Mesh(geometry, geometryMaterial());
    } else if (kind === "obj") {
      const text = new TextDecoder().decode(data);
      const loader = new OBJLoader(manager);
      const materialFile = /^\s*mtllib[ \t]+([^\r\n]+)$/m.exec(text)?.[1].trim();
      if (materialFile && extension === "zip") {
        const entry = localEntry(materialFile, base);
        if (!Object.prototype.hasOwnProperty.call(resources, entry)) throw new PreviewError(missing);
        const path = new URL(".", origin + entry.split("/").map(encodeURIComponent).join("/")).href;
        const materials = new MTLLoader(manager).parse(new TextDecoder().decode(resources[entry]), path);
        loader.setMaterials(materials);
      }
      object = loader.parse(text);
    } else {
      const payload = kind === "glb" ? new Uint8Array(data).buffer : new TextDecoder().decode(data);
      object = (await new GLTFLoader(manager).parseAsync(payload, base)).scene;
    }
    if (resourceError) throw new PreviewError(missing);
    return { object, urls };
  } catch (error) {
    if (object) disposeScene({ object, urls });
    else for (const url of urls.values()) URL.revokeObjectURL(url);
    throw error instanceof PreviewError ? error
      : new PreviewError("Le modèle est illisible, incomplet ou utilise une compression 3D non prise en charge.");
  }
}

export function disposeScene({ object, urls }: SceneFile) {
  const materials = new Set<Material>();
  const textures = new Set<Texture>();
  const geometries = new Set<BufferGeometry>();
  object.traverse((node) => {
    const mesh = node as Mesh;
    if (mesh.geometry instanceof BufferGeometry) geometries.add(mesh.geometry);
    if (mesh.material) {
      for (const material of Array.isArray(mesh.material) ? mesh.material : [mesh.material]) materials.add(material);
    }
  });
  for (const material of materials) {
    for (const value of Object.values(material)) if (value instanceof Texture) textures.add(value);
    material.dispose();
  }
  for (const texture of textures) {
    if (typeof ImageBitmap !== "undefined" && texture.source.data instanceof ImageBitmap) texture.source.data.close();
    texture.dispose();
  }
  for (const geometry of geometries) geometry.dispose();
  for (const url of urls.values()) URL.revokeObjectURL(url);
}
