"use client";

import { Center, OrbitControls } from "@react-three/drei";
import { Canvas } from "@react-three/fiber";
import { Suspense, useMemo } from "react";
import { useStlModel, type StlModelLoader } from "./stl-model";
import { StlPreviewBoundary } from "./stl-preview-boundary";

/** 회전해도 카메라를 벗어나지 않는, 모델을 감싸는 구의 반지름 */
const MODEL_FIT_RADIUS = 18;

function StlMesh({ url, loader }: { url: string; loader?: StlModelLoader }) {
  const geometry = useStlModel(url, loader);
  // 생성 모델은 단위가 제각각(예: Meshy 약 1900)이라 크기를 카메라에 맞춘다.
  const fit = useMemo(() => {
    geometry.computeBoundingSphere();
    const radius = geometry.boundingSphere?.radius ?? 0;
    return radius > 0 ? MODEL_FIT_RADIUS / radius : 1;
  }, [geometry]);

  return (
    // STL은 Z축이 위라 Y축이 위인 화면에 맞게 세운다(상세 미리보기와 같은 방향).
    <mesh geometry={geometry} scale={fit} rotation={[-Math.PI / 2, 0, 0]} castShadow receiveShadow>
      <meshStandardMaterial color="#b2b8c2" roughness={0.4} metalness={0.1} />
    </mesh>
  );
}

interface StlViewerProps {
  url: string;
  compact?: boolean;
  autoRotate?: boolean;
  interactive?: boolean;
  paused?: boolean;
}

export function StlViewer({
  url,
  compact = false,
  autoRotate = false,
  interactive = true,
  paused = false,
}: StlViewerProps) {
  return (
    <div
      className={[
        "relative w-full overflow-hidden",
        compact
          ? "h-full min-h-0 rounded-[18px] bg-[#f6f6f6]"
          : "h-[clamp(320px,60vh,720px)] min-h-0 rounded-lg bg-slate-950 shadow-inner",
      ]
        .join(" ")}
    >
      <StlPreviewBoundary key={url} url={url}>
        {(loader) => (
          <Canvas
            frameloop={paused ? "never" : "always"}
            aria-hidden={!interactive}
            className={interactive ? undefined : "pointer-events-none"}
            camera={{
              fov: compact ? 52 : 75,
              near: 0.1,
              far: 200,
              position: compact ? [0, 14, 42] : [0, 20, 50],
            }}
            shadows
          >
            <ambientLight intensity={0.5} />
            <directionalLight position={[10, 15, 5]} intensity={1.2} />

            <Suspense fallback={null}>
              <Center>
                <StlMesh url={url} loader={loader} />
              </Center>
            </Suspense>

            <OrbitControls
              makeDefault
              enableDamping
              dampingFactor={0.05}
              enableRotate={interactive}
              enableZoom={interactive}
              enablePan={interactive}
              autoRotate={autoRotate}
              autoRotateSpeed={0.8}
              minDistance={10}
              maxDistance={150}
            />
          </Canvas>
        )}
      </StlPreviewBoundary>
    </div>
  );
}
