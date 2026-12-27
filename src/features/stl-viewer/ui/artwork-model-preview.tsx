"use client";

import { t } from "@/shared/i18n";
import { Center, OrbitControls } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Maximize2, Minimize2 } from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Box3, BufferAttribute, Color, MathUtils, Mesh, MeshStandardMaterial, Vector3 } from "three";
import { StlLoading, StlPreviewBoundary, type StlModelLoader } from "@/shared/ui/stl-preview";
import type { ArtworkModelScale } from "../model/artwork-model";
import { clearFailedGlbModel, useGlbModel } from "../model/use-glb-model";
import { useStlModel } from "../model/use-stl-model";

interface StlMeshProps {
  color: string;
  scale: ArtworkModelScale;
  stlUrl: string;
  loader?: StlModelLoader;
  onReady: (url: string) => void;
}

const MODEL_FIT_SIZE = 30;
const STL_UP_TO_SCREEN_UP: [number, number, number] = [-Math.PI / 2, 0, 0];

function StlMesh({ color, scale, stlUrl, loader, onReady }: StlMeshProps) {
  const geometry = useStlModel(stlUrl, loader);
  useEffect(() => onReady(stlUrl), [onReady, stlUrl]);
  // 생성 모델은 단위가 제각각(예: Meshy 약 1900)이라 가장 긴 변을 기본 모델(30)에 맞춰 카메라 안에 들어오게 한다.
  const fit = useMemo(() => {
    geometry.computeBoundingBox();
    return geometry.boundingBox ? fitScale(geometry.boundingBox.getSize(new Vector3())) : 1;
  }, [geometry]);

  return (
    // STL은 Z축이 위(3D 프린팅 관례)라 Y축이 위인 화면에 맞게 세운다.
    <group scale={fit} rotation={STL_UP_TO_SCREEN_UP}>
      <mesh geometry={geometry} scale={scale} castShadow receiveShadow>
        <meshStandardMaterial color={color} roughness={0.45} metalness={0.08} />
      </mesh>
    </group>
  );
}

function fitScale(size: Vector3) {
  const longest = Math.max(size.x, size.y, size.z);
  return longest > 0 ? MODEL_FIT_SIZE / longest : 1;
}

/** 색(텍스처)이 있는 생성 모델. glTF는 Y축이 위라 돌리지 않는다. */
/** 삼각형마다 칠할 색. labels[t]번 삼각형은 colors[labels[t]] 색이다(GLB 삼각형 순서). */
export interface ModelPaint {
  labels: Uint8Array;
  colors: string[];
}

/** 첫 메시를 삼각형별 색(정점 색)으로 칠한다. 삼각형 수가 다르면 칠하지 않는다. */
function applyPaint(model: { traverse: (fn: (object: unknown) => void) => void }, paint: ModelPaint) {
  let painted = false;
  model.traverse((object) => {
    if (painted || !(object instanceof Mesh)) return;
    painted = true;
    const geometry = object.geometry.index ? object.geometry.toNonIndexed() : object.geometry.clone();
    const position = geometry.getAttribute("position");
    if (position.count / 3 !== paint.labels.length) return;
    const palette = paint.colors.map((hex) => new Color(hex));
    const colors = new Float32Array(position.count * 3);
    paint.labels.forEach((label, triangle) => {
      const color = palette[label] ?? palette[0];
      for (let k = 0; k < 3; k++) color.toArray(colors, (triangle * 3 + k) * 3);
    });
    geometry.deleteAttribute("uv");
    geometry.setAttribute("color", new BufferAttribute(colors, 3));
    object.geometry = geometry;
    object.material = new MeshStandardMaterial({ vertexColors: true, roughness: 0.6 });
  });
}

function GlbModel({ url, paint, onReady }: { url: string; paint?: ModelPaint; onReady: (url: string) => void }) {
  const { scene } = useGlbModel(url);
  useEffect(() => onReady(url), [onReady, url]);
  // 같은 모델을 미리보기와 출력 확인창 두 캔버스에 그리므로 복제해서 쓴다.
  const { model, fit } = useMemo(() => {
    const model = scene.clone();
    if (paint) applyPaint(model, paint);
    return { model, fit: fitScale(new Box3().setFromObject(model).getSize(new Vector3())) };
  }, [scene, paint]);

  return (
    <group scale={fit}>
      <primitive object={model} />
    </group>
  );
}

const ZOOM_DAMPING = 10;

function PreviewOrbitControls({ cameraDistance }: { cameraDistance: number }) {
  const camera = useThree((state) => state.camera);
  const invalidate = useThree((state) => state.invalidate);
  const controlsRef = useRef<ComponentRef<typeof OrbitControls>>(null);
  const previousDistanceRef = useRef(cameraDistance);
  const targetDistanceRef = useRef<number | null>(null);
  const zoomRequestedAtRef = useRef<number | null>(null);
  const previousZoomDeltaRef = useRef(0);

  useEffect(() => {
    const distanceChange = cameraDistance - previousDistanceRef.current;
    previousDistanceRef.current = cameraDistance;
    const controls = controlsRef.current;
    if (!controls || distanceChange === 0) {
      return;
    }

    if (targetDistanceRef.current === null) {
      zoomRequestedAtRef.current = performance.now();
      previousZoomDeltaRef.current = 0;
    }
    targetDistanceRef.current = MathUtils.clamp(
      (targetDistanceRef.current ?? controls.getDistance()) + distanceChange,
      controls.minDistance,
      controls.maxDistance,
    );
    if (!document.hidden) invalidate();
  }, [cameraDistance, invalidate]);

  useEffect(() => {
    const handleVisibilityChange = () => {
      previousZoomDeltaRef.current = 0;
      if (document.hidden || targetDistanceRef.current === null) return;
      // Resume from the visibility transition, excluding time spent in the background.
      zoomRequestedAtRef.current = performance.now();
      invalidate();
    };
    document.addEventListener("visibilitychange", handleVisibilityChange);
    handleVisibilityChange();
    return () => document.removeEventListener("visibilitychange", handleVisibilityChange);
  }, [invalidate]);

  // Update distance before OrbitControls applies its rotation and pan damping.
  useFrame((_, delta) => {
    const controls = controlsRef.current;
    const targetDistance = targetDistanceRef.current;
    if (!controls || targetDistance === null || document.hidden) {
      return;
    }

    // Only the first zoom frame can include time before the user's request.
    const requestedAt = zoomRequestedAtRef.current;
    zoomRequestedAtRef.current = null;
    const elapsed = requestedAt === null ? delta : Math.min(delta, (performance.now() - requestedAt) / 1000);
    // Five damping time constants cover virtually the entire zoom. Allow a sustained
    // slower cadence too, while smoothly discounting an unexpectedly long visible gap.
    const regularInterval = Math.max(5 / ZOOM_DAMPING, previousZoomDeltaRef.current);
    const overrun = Math.max(0, elapsed / regularInterval - 1);
    const frameDelta = elapsed / (1 + overrun * overrun);
    // Adapt to repeated slow frames without trusting an isolated stall as the new cadence.
    previousZoomDeltaRef.current = Math.min(elapsed, regularInterval + frameDelta);
    let nextDistance = MathUtils.damp(controls.getDistance(), targetDistance, ZOOM_DAMPING, frameDelta);
    if (Math.abs(nextDistance - targetDistance) < 0.01) {
      nextDistance = targetDistance;
      targetDistanceRef.current = null;
    } else {
      // Programmatic zoom must continue even below OrbitControls' change threshold.
      invalidate();
    }

    camera.position.sub(controls.target).setLength(nextDistance).add(controls.target);
  }, -2);

  return (
    <OrbitControls
      ref={controlsRef}
      makeDefault
      enableDamping
      dampingFactor={0.05}
      minDistance={10}
      maxDistance={90}
      onStart={() => {
        targetDistanceRef.current = null;
        zoomRequestedAtRef.current = null;
        previousZoomDeltaRef.current = 0;
      }}
    />
  );
}

interface ArtworkModelPreviewProps {
  cameraDistance?: number;
  color?: string;
  scale?: ArtworkModelScale;
  showFullscreenControl?: boolean;
  recoverOnError?: boolean;
  fullscreenButtonPosition?: "top-right" | "bottom-right";
  static?: boolean;
  stlUrl: string;
  /** 있으면 STL 대신 색 있는 GLB로 보여준다. */
  glbUrl?: string;
  /** 있으면 모델을 받는 동안 먼저 보여준다. */
  thumbnailUrl?: string;
  /** GLB를 원래 텍스처 대신 이 색으로 칠해 보여준다(컬러 출력 미리보기). */
  paint?: ModelPaint;
  variant?: "detail" | "detail-compact" | "create";
}

export function ArtworkModelPreview({
  cameraDistance = 42,
  color = "#9ca3af",
  scale = [1, 1, 1],
  showFullscreenControl = true,
  recoverOnError = true,
  fullscreenButtonPosition = "bottom-right",
  static: isStatic = false,
  stlUrl,
  glbUrl,
  thumbnailUrl,
  paint,
  variant = "detail",
}: ArtworkModelPreviewProps) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [readyUrl, setReadyUrl] = useState<string>();
  const modelUrl = glbUrl || stlUrl;
  const [initialCamera] = useState(() => ({
    fov: 52,
    near: 0.1,
    far: 200,
    position: (isStatic
      ? [cameraDistance * 0.55, cameraDistance * 0.45, cameraDistance * 0.65]
      : [0, 14, cameraDistance]) as [number, number, number],
  }));

  useEffect(() => {
    const handleFullscreenChange = () => {
      setIsFullscreen(document.fullscreenElement === previewRef.current);
    };

    document.addEventListener("fullscreenchange", handleFullscreenChange);
    return () => document.removeEventListener("fullscreenchange", handleFullscreenChange);
  }, []);

  const handleFullscreen = async () => {
    if (!previewRef.current) return;

    try {
      if (document.fullscreenElement) {
        await document.exitFullscreen();
        return;
      }

      await previewRef.current.requestFullscreen();
    } catch {
      setIsFullscreen(false);
    }
  };

  const renderCanvas = (loader?: StlModelLoader) => (
    <>
      <Canvas camera={initialCamera} frameloop="demand" shadows>
        <ambientLight intensity={0.75} />
        <directionalLight position={[10, 15, 8]} intensity={1.1} />
        <Suspense fallback={null}>
          <Center>
            {glbUrl
              ? <GlbModel url={glbUrl} paint={paint} onReady={setReadyUrl} />
              : <StlMesh color={color} scale={scale} stlUrl={stlUrl} loader={loader} onReady={setReadyUrl} />}
          </Center>
        </Suspense>
        {!isStatic && <PreviewOrbitControls cameraDistance={cameraDistance} />}
      </Canvas>
      {!isStatic && readyUrl !== modelUrl && <StlLoading key={modelUrl} url={modelUrl} thumbnailUrl={thumbnailUrl} />}
    </>
  );

  return (
    <div
      ref={previewRef}
      className={[
        "relative isolate overflow-hidden",
        isStatic && "pointer-events-none",
        isFullscreen
          ? "h-full w-full rounded-none bg-[#f5f5f5]"
          : variant === "create"
            ? "h-full w-full rounded-[28px] bg-[#f5f5f5]"
            : variant === "detail-compact"
              ? "h-full w-full rounded-xl bg-transparent"
              : "aspect-[4/3] min-h-[280px] w-full rounded-[22px] bg-[#f5f5f5] sm:min-h-[340px] md:max-lg:max-h-[400px] lg:aspect-auto lg:h-[clamp(240px,calc(100dvh-378px),420px)] lg:min-h-0 lg:max-w-[504px] lg:rounded-[46px]",
      ].join(" ")}
    >
      {recoverOnError ? (
        <StlPreviewBoundary key={stlUrl} url={stlUrl} canRetry={!isStatic}
          onRetry={() => { if (glbUrl) clearFailedGlbModel(glbUrl); }}>
          {renderCanvas}
        </StlPreviewBoundary>
      ) : renderCanvas()}

      {showFullscreenControl && (
        <button
          type="button"
          onClick={handleFullscreen}
          aria-label={isFullscreen ? t("전체화면 닫기") : t("전체화면으로 보기")}
          title={isFullscreen ? t("전체화면 닫기") : t("전체화면으로 보기")}
          className={[
            "absolute right-4 z-30 flex h-10 w-10 items-center justify-center rounded-full bg-white/90 text-gray-900 shadow-sm transition hover:bg-white",
            fullscreenButtonPosition === "top-right" ? "top-4" : "bottom-4",
          ].join(" ")}
        >
          {isFullscreen ? (
            <Minimize2 className="h-5 w-5" aria-hidden="true" />
          ) : (
            <Maximize2 className="h-5 w-5" aria-hidden="true" />
          )}
        </button>
      )}
    </div>
  );
}
