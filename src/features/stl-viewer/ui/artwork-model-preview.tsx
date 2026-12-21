"use client";

import { Center, OrbitControls, useGLTF } from "@react-three/drei";
import { Canvas, useFrame, useThree } from "@react-three/fiber";
import { Maximize2, Minimize2 } from "lucide-react";
import { Suspense, useEffect, useMemo, useRef, useState, type ComponentRef } from "react";
import { Box3, MathUtils, Vector3 } from "three";
import { StlPreviewBoundary, type StlModelLoader } from "@/shared/ui/stl-preview";
import type { ArtworkModelScale } from "../model/artwork-model";
import { useStlModel } from "../model/use-stl-model";

interface StlMeshProps {
  color: string;
  scale: ArtworkModelScale;
  stlUrl: string;
  loader?: StlModelLoader;
}

const MODEL_FIT_SIZE = 30;
const STL_UP_TO_SCREEN_UP: [number, number, number] = [-Math.PI / 2, 0, 0];

function StlMesh({ color, scale, stlUrl, loader }: StlMeshProps) {
  const geometry = useStlModel(stlUrl, loader);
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
function GlbModel({ url }: { url: string }) {
  const { scene } = useGLTF(url);
  // 같은 모델을 미리보기와 출력 확인창 두 캔버스에 그리므로 복제해서 쓴다.
  const { model, fit } = useMemo(() => {
    const model = scene.clone();
    return { model, fit: fitScale(new Box3().setFromObject(model).getSize(new Vector3())) };
  }, [scene]);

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
  variant = "detail",
}: ArtworkModelPreviewProps) {
  const previewRef = useRef<HTMLDivElement>(null);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [initialCamera] = useState(() => ({
    fov: 42,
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
    <Canvas camera={initialCamera} frameloop="demand" shadows>
      <ambientLight intensity={0.75} />
      <directionalLight position={[10, 15, 8]} intensity={1.1} />
      <Suspense fallback={null}>
        <Center>
          {glbUrl ? <GlbModel url={glbUrl} /> : <StlMesh color={color} scale={scale} stlUrl={stlUrl} loader={loader} />}
        </Center>
      </Suspense>
      {!isStatic && <PreviewOrbitControls cameraDistance={cameraDistance} />}
    </Canvas>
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
              : "aspect-[4/3] min-h-[280px] w-full rounded-[22px] bg-[#f5f5f5] sm:min-h-[340px] lg:aspect-auto lg:h-[328px] lg:min-h-0 lg:max-w-[504px] lg:rounded-[46px]",
      ].join(" ")}
    >
      {recoverOnError ? (
        <StlPreviewBoundary key={stlUrl} url={stlUrl} canRetry={!isStatic}>
          {renderCanvas}
        </StlPreviewBoundary>
      ) : renderCanvas()}

      {showFullscreenControl && (
        <button
          type="button"
          onClick={handleFullscreen}
          aria-label={isFullscreen ? "전체화면 닫기" : "전체화면으로 보기"}
          title={isFullscreen ? "전체화면 닫기" : "전체화면으로 보기"}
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
