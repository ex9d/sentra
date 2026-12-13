import {
  AdaptiveDpr,
  BakeShadows,
  OrbitControls as DreiOrbitControls,
} from "@react-three/drei";
import { Canvas, invalidate, useFrame, useThree } from "@react-three/fiber";
import {
  useAsset3DManifest,
  useAvatar3DManifest,
} from "@renderer/features/avatar/hooks/useAvatar3DManifest";
import React, {
  Suspense,
  useCallback,
  useEffect,
  useRef,
  useState,
} from "react";
import * as THREE from "three";
import type { OrbitControls as OrbitControlsImpl } from "three-stdlib";
import {
  dispose3DObject,
  load3DObjectFromUrl,
  ObjectType,
} from "./avatar3DUtils";
import {
  AssetFireEffects,
  AssetSparklesEffects,
  useAssetFires,
  useAssetSparkles,
} from "./effects";
interface Model3DViewerProps {
  userId?: string;
  assetId?: number | null;
  assetTypeId?: number | null;
  manifestUrl?: string;
  type?: ObjectType;
  cookie?: string;
  className?: string;
  autoRotateSpeed?: number;
  cameraDistanceFactor?: number;
  enableRotate?: boolean;
  enableZoom?: boolean;
  enablePan?: boolean;
  zoomLimits?: {
    min: number;
    max: number;
  };
  fov?: number;
  enableFireEffects?: boolean;
  enableSparklesEffects?: boolean;
  resetSignal?: number;
  onLoad?: () => void;
  onError?: (error: string) => void;
  onLoadStart?: () => void;
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
}
interface Avatar3DThumbnailProps {
  userId?: string;
  assetId?: number | null;
  assetTypeId?: number | null;
  manifestUrl?: string;
  type?: ObjectType;
  cookie?: string;
  className?: string;
  autoRotateSpeed?: number;
  cameraDistanceFactor?: number;
  manualRotationEnabled?: boolean;
  manualRotationSensitivity?: number;
  manualZoomEnabled?: boolean;
  manualPanEnabled?: boolean;
  manualZoomLimits?: {
    min: number;
    max: number;
  };
  manualZoomSpeed?: number;
  verticalOffset?: number;
  onError?: (error: string) => void;
  onMouseEnter?: React.MouseEventHandler<HTMLDivElement>;
  onMouseLeave?: React.MouseEventHandler<HTMLDivElement>;
}
interface Object3DLoaderProps {
  manifestUrl: string;
  objectName: string;
  cameraDistanceFactor: number;
  objectType: ObjectType;
  onLoad: () => void;
  onError: (error: string) => void;
}
interface SceneControlsProps {
  autoRotate: boolean;
  autoRotateSpeed: number;
  enableRotate: boolean;
  enableZoom: boolean;
  enablePan: boolean;
  minDistance: number;
  maxDistance: number;
  controlsRef?: React.MutableRefObject<OrbitControlsImpl | null>;
}
interface AnimatedRigProps {
  children: React.ReactNode;
  isLoaded: boolean;
  objectType: ObjectType;
}
const AnimatedRig: React.FC<AnimatedRigProps> = ({
  children,
  isLoaded,
  objectType,
}) => {
  const outerRef = useRef<THREE.Group>(null!);
  const innerRef = useRef<THREE.Group>(null!);
  const targetY = objectType === "avatar" ? -1.2 : 0;
  const startY = -8;
  const animationCompleteRef = useRef(false);
  useEffect(() => {
    if (!isLoaded) {
      animationCompleteRef.current = false;
    }
  }, [isLoaded]);
  useFrame(() => {
    if (!outerRef.current || animationCompleteRef.current) return;
    const target = isLoaded ? targetY : startY;
    const currentY = outerRef.current.position.y;
    const targetScale = isLoaded ? 1 : 0.9;
    const currentScale = outerRef.current.scale.x;
    const yDiff = Math.abs(currentY - target);
    const scaleDiff = Math.abs(currentScale - targetScale);
    if (yDiff < 0.001 && scaleDiff < 0.001 && isLoaded) {
      outerRef.current.position.y = target;
      outerRef.current.scale.setScalar(targetScale);
      animationCompleteRef.current = true;
      invalidate();
      return;
    }
    outerRef.current.position.y = THREE.MathUtils.lerp(currentY, target, 0.08);
    outerRef.current.scale.setScalar(
      THREE.MathUtils.lerp(currentScale, targetScale, 0.08),
    );
    invalidate();
  });
  return (
    <group ref={outerRef} position={[0, startY, 0]} scale={0.9}>
      <group ref={innerRef}>{children}</group>
    </group>
  );
};
const Object3DLoader: React.FC<Object3DLoaderProps> = ({
  manifestUrl,
  objectName,
  cameraDistanceFactor,
  objectType,
  onLoad,
  onError,
}) => {
  const groupRef = useRef<THREE.Group>(null);
  const objectRef = useRef<THREE.Object3D | null>(null);
  const { camera } = useThree();
  const onLoadRef = useRef(onLoad);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onLoadRef.current = onLoad;
    onErrorRef.current = onError;
  });
  useEffect(() => {
    let cancelled = false;
    const group = groupRef.current;
    const loadObject = async () => {
      try {
        const object = await load3DObjectFromUrl(manifestUrl, objectName);
        if (cancelled) {
          dispose3DObject(object);
          return;
        }
        if (objectRef.current && group) {
          group.remove(objectRef.current);
          dispose3DObject(objectRef.current);
        }
        if (group) {
          const box = new THREE.Box3().setFromObject(object);
          const center = new THREE.Vector3();
          box.getCenter(center);
          object.position.sub(center);
          group.add(object);
          objectRef.current = object;
          const centeredBox = new THREE.Box3().setFromObject(object);
          const size = new THREE.Vector3();
          centeredBox.getSize(size);
          const maxDim = Math.max(size.x, size.y, size.z);
          const fov = (camera as THREE.PerspectiveCamera).fov * (Math.PI / 180);
          let cameraZ =
            Math.abs(maxDim / 2 / Math.tan(fov / 2)) * cameraDistanceFactor;
          const minZ = objectType === "asset" ? 1 : 5;
          const maxZ = objectType === "asset" ? 12 : 24;
          cameraZ = Math.max(minZ, Math.min(cameraZ, maxZ));
          camera.position.set(0, 0, cameraZ);
          camera.lookAt(0, 0, 0);
        }
        onLoadRef.current();
      } catch (err: any) {
        if (!cancelled) {
          const errMsg = err?.message || "Failed to load 3D object";
          if (errMsg !== "No imageUrl found in avatar thumbnail data.") {
            console.error(`Failed to load 3D thumbnail`, err);
          }
          onErrorRef.current(errMsg);
        }
      }
    };
    loadObject();
    return () => {
      cancelled = true;
      if (objectRef.current && group) {
        group.remove(objectRef.current);
        dispose3DObject(objectRef.current);
        objectRef.current = null;
      }
    };
  }, [manifestUrl, objectName, cameraDistanceFactor, objectType, camera]);
  return <group ref={groupRef} />;
};
const SceneControls: React.FC<SceneControlsProps> = ({
  autoRotate,
  autoRotateSpeed,
  enableRotate,
  enableZoom,
  enablePan,
  minDistance,
  maxDistance,
  controlsRef,
}) => {
  return (
    <DreiOrbitControls
      ref={controlsRef}
      autoRotate={autoRotate}
      autoRotateSpeed={autoRotateSpeed}
      enableRotate={enableRotate}
      enableZoom={enableZoom}
      enablePan={enablePan}
      minDistance={minDistance}
      maxDistance={maxDistance}
      minPolarAngle={Math.PI / 4}
      maxPolarAngle={Math.PI / 1.5}
      dampingFactor={0.05}
      enableDamping
      onChange={() => invalidate()}
      mouseButtons={{
        LEFT: THREE.MOUSE.ROTATE,
        MIDDLE: THREE.MOUSE.DOLLY,
        RIGHT: enablePan
          ? THREE.MOUSE.PAN
          : (undefined as unknown as THREE.MOUSE),
      }}
    />
  );
};
export class PreviewErrorBoundary extends React.Component<
  { children: React.ReactNode; onError: (message: string) => void },
  { failed: boolean }
> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError(
      "3D rendering is unavailable. Please retry the preview.",
    );
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}
const SceneLighting: React.FC<{
  objectType: ObjectType;
}> = ({ objectType }) => {
  return (
    <>
      <hemisphereLight
        args={[0xffffff, 0x080820, objectType === "asset" ? 1.2 : 1.1]}
      />
      <directionalLight
        position={[6, 16, 10]}
        intensity={objectType === "asset" ? 1.6 : 1.5}
        castShadow
        shadow-bias={-0.0001}
      />
      <directionalLight
        position={[-6, 4, -12]}
        intensity={objectType === "asset" ? 0.7 : 0.6}
      />
      {objectType === "asset" && (
        <directionalLight position={[-4, -2, 6]} intensity={0.4} />
      )}
    </>
  );
};
export const Model3DViewer: React.FC<Model3DViewerProps> = ({
  userId,
  assetId,
  assetTypeId,
  manifestUrl,
  type: explicitType,
  cookie,
  className = "",
  autoRotateSpeed = 0.4,
  cameraDistanceFactor,
  enableRotate = true,
  enableZoom = true,
  enablePan = false,
  zoomLimits,
  fov: customFov,
  enableFireEffects = true,
  enableSparklesEffects = true,
  resetSignal = 0,
  onLoad,
  onError,
  onLoadStart,
  onMouseEnter,
  onMouseLeave,
}) => {
  const [isLoading, setIsLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [retryAttempt, setRetryAttempt] = useState(0);
  const controlsRef = useRef<OrbitControlsImpl | null>(null);
  const objectType: ObjectType = explicitType || (userId ? "avatar" : "asset");
  const objectId = userId || assetId;
  const { data: fires = [] } = useAssetFires(
    objectType === "asset" ? assetId : null,
    enableFireEffects && objectType === "asset",
  );
  const hasFireEffects = fires.length > 0;
  const { data: sparkles = [] } = useAssetSparkles(
    objectType === "asset" ? assetId : null,
    enableSparklesEffects && objectType === "asset",
  );
  const hasSparklesEffects = sparkles.length > 0;
  const {
    data: avatarManifestUrl,
    error: avatarError,
    refetch: refetchAvatar,
  } = useAvatar3DManifest(
    !manifestUrl && objectType === "avatar" && userId ? userId : undefined,
    cookie,
  );
  const {
    data: assetManifestUrl,
    error: assetError,
    refetch: refetchAsset,
  } = useAsset3DManifest(
    !manifestUrl && objectType === "asset" && assetId ? assetId : undefined,
    cookie,
    { assetTypeId },
  );
  const effectiveManifestUrl =
    manifestUrl || avatarManifestUrl || assetManifestUrl;
  const manifestError = avatarError || assetError;
  const effectiveZoomLimits =
    zoomLimits ??
    (objectType === "asset" ? { min: 1, max: 15 } : { min: 4, max: 26 });
  const effectiveCameraDistanceFactor =
    cameraDistanceFactor ?? (objectType === "asset" ? 2.2 : 1.8);
  const onLoadRef = useRef(onLoad);
  const onErrorRef = useRef(onError);
  useEffect(() => {
    onLoadRef.current = onLoad;
    onErrorRef.current = onError;
  });
  const fov = customFov ?? (objectType === "asset" ? 40 : 45);
  const initialCameraZ = objectType === "asset" ? 5 : 12;
  const handleLoad = useCallback(() => {
    setIsLoading(false);
    setError(null);
    if (controlsRef.current) {
      controlsRef.current.saveState();
      controlsRef.current.update();
    }
    onLoadRef.current?.();
  }, []);
  const handleError = useCallback((errorMessage: string) => {
    setError(errorMessage);
    setIsLoading(false);
    onErrorRef.current?.(errorMessage);
  }, []);
  const onLoadStartRef = useRef(onLoadStart);
  useEffect(() => {
    onLoadStartRef.current = onLoadStart;
  });
  useEffect(() => {
    if (effectiveManifestUrl) {
      setIsLoading(true);
      setError(null);
      onLoadStartRef.current?.();
    }
  }, [effectiveManifestUrl]);
  useEffect(() => {
    if (controlsRef.current) {
      controlsRef.current.reset();
      controlsRef.current.update();
    }
  }, [resetSignal]);
  useEffect(() => {
    setError(null);
    setIsLoading(true);
  }, [objectType, objectId]);
  useEffect(() => {
    if (manifestError) {
      const errorMessage =
        manifestError.message || "Failed to load 3D manifest";
      setError(errorMessage);
      setIsLoading(false);
      onErrorRef.current?.(errorMessage);
    }
  }, [manifestError, objectType, objectId]);
  const combinedClassName = `relative w-full h-full ${className}`.trim();
  const isAutoRotating = autoRotateSpeed > 0 && !enableRotate;
  const needsAlwaysFrameloop =
    isAutoRotating || hasFireEffects || hasSparklesEffects;
  const retry = () => {
    setError(null);
    setIsLoading(true);
    setRetryAttempt((attempt) => attempt + 1);
    if (!manifestUrl)
      void (objectType === "avatar" ? refetchAvatar() : refetchAsset());
  };
  if (!effectiveManifestUrl && !error) {
    return <div className={combinedClassName} />;
  }
  return (
    <div
      className={combinedClassName}
      style={{
        cursor: enableRotate ? "grab" : undefined,
      }}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
      onContextMenu={enablePan ? (e) => e.preventDefault() : undefined}
    >
      {effectiveManifestUrl && !error && (
        <PreviewErrorBoundary
          key={`${effectiveManifestUrl}-${retryAttempt}`}
          onError={handleError}
        >
          <Canvas
            key={`${effectiveManifestUrl}-${retryAttempt}`}
            frameloop={needsAlwaysFrameloop ? "always" : "demand"}
            camera={{
              fov,
              near: 0.1,
              far: 1000,
              position: [0, 0, initialCameraZ],
            }}
            gl={{
              antialias: true,
              alpha: true,
              powerPreference: "high-performance",
            }}
            performance={{ min: 0.5 }}
            fallback={
              <span>3D rendering is not supported on this device.</span>
            }
            onCreated={({ gl }) => {
              gl.outputColorSpace = THREE.SRGBColorSpace;
              gl.toneMapping = THREE.NoToneMapping;
            }}
            style={{
              position: "absolute",
              inset: 0,
              width: "100%",
              height: "100%",
              background: "transparent",
            }}
          >
            <BakeShadows />
            <AdaptiveDpr pixelated />
            <SceneLighting objectType={objectType} />
            <SceneControls
              autoRotate={autoRotateSpeed > 0 && !enableRotate}
              autoRotateSpeed={autoRotateSpeed}
              enableRotate={enableRotate}
              enableZoom={enableZoom}
              enablePan={enablePan}
              minDistance={effectiveZoomLimits.min}
              maxDistance={effectiveZoomLimits.max}
              controlsRef={controlsRef}
            />
            <Suspense fallback={null}>
              <AnimatedRig isLoaded={!isLoading} objectType={objectType}>
                <Object3DLoader
                  manifestUrl={effectiveManifestUrl}
                  objectName={
                    objectId ? `${objectType}_${objectId}` : "render_preview"
                  }
                  cameraDistanceFactor={effectiveCameraDistanceFactor}
                  objectType={objectType}
                  onLoad={handleLoad}
                  onError={handleError}
                />

                {hasFireEffects && <AssetFireEffects fires={fires} scale={1} />}

                {hasSparklesEffects && (
                  <AssetSparklesEffects sparkles={sparkles} scale={1} />
                )}
              </AnimatedRig>
            </Suspense>
          </Canvas>
        </PreviewErrorBoundary>
      )}
      {error && (
        <div
          role="alert"
          className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 p-3 text-center text-xs text-[var(--color-text-secondary)]"
        >
          <span>{error}</span>
          <button
            type="button"
            onClick={retry}
            className="rounded-md border border-[var(--color-border)] bg-[var(--color-surface)] px-3 py-1.5 text-[var(--color-text-primary)] hover:bg-[var(--color-surface-hover)]"
          >
            Retry 3D preview
          </button>
        </div>
      )}
    </div>
  );
};
const Avatar3DThumbnail: React.FC<Avatar3DThumbnailProps> = ({
  userId,
  assetId,
  assetTypeId,
  manifestUrl,
  type,
  cookie,
  className,
  autoRotateSpeed = 0.004,
  manualRotationEnabled = false,
  manualZoomEnabled = false,
  manualPanEnabled = false,
  manualZoomLimits,
  cameraDistanceFactor,
  onError,
  onMouseEnter,
  onMouseLeave,
}) => {
  return (
    <Model3DViewer
      userId={userId}
      assetId={assetId}
      assetTypeId={assetTypeId}
      manifestUrl={manifestUrl}
      type={type}
      cookie={cookie}
      className={className}
      autoRotateSpeed={manualRotationEnabled ? 0 : autoRotateSpeed * 100}
      enableRotate={manualRotationEnabled}
      enableZoom={manualZoomEnabled}
      enablePan={manualPanEnabled}
      zoomLimits={manualZoomLimits}
      cameraDistanceFactor={cameraDistanceFactor}
      onError={onError}
      onMouseEnter={onMouseEnter}
      onMouseLeave={onMouseLeave}
    />
  );
};
export default Avatar3DThumbnail;
