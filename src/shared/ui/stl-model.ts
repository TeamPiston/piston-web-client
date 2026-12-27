"use client";

import { useLoader } from "@react-three/fiber";
import { STLLoader } from "three/examples/jsm/loaders/STLLoader.js";
import { withDownloadProgress } from "./stl-download";

class PreviewStlLoader extends STLLoader {
  override load(...[url, onLoad, onProgress, onError]: Parameters<STLLoader["load"]>) {
    super.load(url, ...withDownloadProgress(url, onLoad, onProgress, onError));
  }

  override parse(data: ArrayBuffer) {
    const geometry = super.parse(data);
    const positions = geometry.getAttribute("position");
    const normals = geometry.getAttribute("normal");
    if (
      positions.count < 3 || positions.count % 3 !== 0 || !positions.array.every(Number.isFinite) ||
      !normals || normals.count !== positions.count || !normals.array.every(Number.isFinite)
    ) {
      geometry.dispose();
      throw new Error("The STL does not contain valid triangles");
    }
    return geometry;
  }
}

export type StlModelLoader = PreviewStlLoader;

export function createStlRetryLoader() {
  // Fiber compares loader instances by reference when matching the URL cache key.
  return new PreviewStlLoader();
}

export function clearStlRetryLoader(loader: StlModelLoader, url: string) {
  useLoader.clear(loader, url);
}

export function useStlModel(url: string, loader: StlModelLoader | typeof PreviewStlLoader = PreviewStlLoader) {
  return useLoader(loader, url);
}

export function clearStlModel(url: string) {
  useLoader.clear(PreviewStlLoader, url);
}
