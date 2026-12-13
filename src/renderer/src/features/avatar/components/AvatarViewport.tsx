import { Account } from "@renderer/types";
import React, { lazy, Suspense } from "react";
import { AvatarControls } from "./AvatarControls";
import { AvatarTypeSwitch } from "./AvatarTypeSwitch";
const Model3DViewer = lazy(() =>
  import("@renderer/components/Avatar/Avatar3DThumbnail").then((mod) => ({
    default: mod.Model3DViewer,
  })),
);
interface AvatarViewportProps {
  userId?: string;
  cookie?: string;
  account?: Account | null;
  currentAvatarType?: "R6" | "R15" | null;
  isRendering: boolean;
  renderText: string;
  onRefresh: () => void;
  onReset: () => void;
  resetSignal?: number;
  onRenderStart?: () => void;
  onRenderComplete?: () => void;
  onRenderError?: (error: string) => void;
  onRenderStatusChange?: (status: string) => void;
  isLargeScreen: boolean;
  isResizing: boolean;
  onResizeStart: (e: React.MouseEvent) => void;
  avatarRenderWidth: number;
  containerRef: React.RefObject<HTMLDivElement | null>;
}
export const AvatarViewport: React.FC<AvatarViewportProps> = ({
  userId,
  cookie,
  account,
  currentAvatarType,
  isRendering,
  onRefresh,
  onReset,
  resetSignal = 0,
  onRenderStart,
  onRenderComplete,
  onRenderError,
  isLargeScreen,
  containerRef,
}) => {
  return (
    <div
      ref={containerRef}
      className="w-full h-full bg-[var(--color-surface)] border-b lg:border-b-0 lg:border-r border-[var(--color-border)] relative flex flex-col shrink-0"
      style={{
        height: isLargeScreen ? "100%" : "40vh",
      }}
    >
      <AvatarControls
        onRefresh={onRefresh}
        onReset={onReset}
        isRendering={isRendering}
      />

      <div className="absolute top-4 left-4 z-10">
        <AvatarTypeSwitch
          account={account || null}
          currentAvatarType={currentAvatarType || null}
        />
      </div>

      <div className="flex-1 relative overflow-hidden flex items-center justify-center bg-[radial-gradient(circle_at_center,_var(--tw-gradient-stops))] from-neutral-800 via-neutral-900 to-neutral-950">
        <div
          className="absolute inset-0 opacity-20 pointer-events-none"
          style={{
            backgroundImage:
              "linear-gradient(0deg, transparent 24%, rgba(255, 255, 255, .05) 25%, rgba(255, 255, 255, .05) 26%, transparent 27%, transparent 74%, rgba(255, 255, 255, .05) 75%, rgba(255, 255, 255, .05) 76%, transparent 77%, transparent), linear-gradient(90deg, transparent 24%, rgba(255, 255, 255, .05) 25%, rgba(255, 255, 255, .05) 26%, transparent 27%, transparent 74%, rgba(255, 255, 255, .05) 75%, rgba(255, 255, 255, .05) 76%, transparent 77%, transparent)",
            backgroundSize: "50px 50px",
            transform:
              "perspective(500px) rotateX(60deg) translateY(100px) scale(2)",
          }}
        />

        <Suspense fallback={null}>
          <Model3DViewer
            userId={userId}
            type="avatar"
            cookie={cookie}
            enableRotate={true}
            enableZoom={true}
            enablePan={true}
            autoRotateSpeed={0}
            resetSignal={resetSignal}
            onLoadStart={onRenderStart}
            onLoad={onRenderComplete}
            onError={onRenderError}
          />
        </Suspense>
      </div>
    </div>
  );
};
