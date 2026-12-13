import {
  Avatar,
  AvatarFallback,
  AvatarImage,
} from "@renderer/components/UI/display/Avatar";
import { AnimatePresence, motion } from "framer-motion";
import { X } from "lucide-react";
import React, { lazy, Suspense, useEffect, useState } from "react";
import { ProfileData } from "../hooks/useProfileData";
const Avatar3DThumbnail = lazy(
  () => import("@renderer/components/Avatar/Avatar3DThumbnail"),
);
interface ExpandedAvatarModalProps {
  isOpen: boolean;
  onClose: () => void;
  userId: number;
  profile: ProfileData;
  cookie?: string;
}
export const ExpandedAvatarModal: React.FC<ExpandedAvatarModalProps> = ({
  isOpen,
  onClose,
  userId,
  profile,
  cookie,
}) => {
  const [shouldMount3D, setShouldMount3D] = useState(false);
  useEffect(() => {
    if (isOpen) {
      setShouldMount3D(true);
    }
  }, [isOpen]);
  useEffect(() => {
    const handleEscape = (e: KeyboardEvent) => {
      if (e.key === "Escape" && isOpen) {
        e.stopPropagation();
        e.preventDefault();
        onClose();
      }
    };
    if (isOpen) {
      window.addEventListener("keydown", handleEscape, true);
      return () => {
        window.removeEventListener("keydown", handleEscape, true);
      };
    }
    return undefined;
  }, [isOpen, onClose]);
  const handleExitComplete = () => {
    setShouldMount3D(false);
  };
  return (
    <AnimatePresence onExitComplete={handleExitComplete}>
      {isOpen && (
        <motion.div
          role="dialog"
          aria-modal="true"
          aria-label={`${profile.displayName || profile.username || "User"} avatar preview`}
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.3 }}
          className="fixed inset-0 z-system flex items-center justify-center"
          onClick={onClose}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            className="absolute inset-0 bg-black/90 backdrop-blur-xl"
          />

          <div
            className="absolute inset-0 opacity-20 pointer-events-none"
            style={{
              backgroundImage:
                "linear-gradient(0deg, transparent 24%, rgba(255, 255, 255, .03) 25%, rgba(255, 255, 255, .03) 26%, transparent 27%, transparent 74%, rgba(255, 255, 255, .03) 75%, rgba(255, 255, 255, .03) 76%, transparent 77%, transparent), linear-gradient(90deg, transparent 24%, rgba(255, 255, 255, .03) 25%, rgba(255, 255, 255, .03) 26%, transparent 27%, transparent 74%, rgba(255, 255, 255, .03) 75%, rgba(255, 255, 255, .03) 76%, transparent 77%, transparent)",
              backgroundSize: "80px 80px",
              transform:
                "perspective(1000px) rotateX(60deg) translateY(20%) scale(2)",
              transformOrigin: "center center",
            }}
          />

          <div className="absolute inset-0 bg-[radial-gradient(ellipse_at_center,_transparent_0%,_rgba(0,0,0,0.6)_100%)] pointer-events-none" />

          <motion.button
            initial={{ opacity: 0, scale: 0.9 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.9 }}
            transition={{ delay: 0.1 }}
            onClick={(e) => {
              e.stopPropagation();
              onClose();
            }}
            aria-label="Close avatar preview"
            className="absolute top-10 right-6 z-10 p-3 bg-[var(--color-surface)]/80 hover:bg-[var(--color-surface-hover)] text-[var(--color-text-primary)] rounded-full transition-colors backdrop-blur-md border border-[var(--color-border-strong)]/50 cursor-pointer"
          >
            <X size={24} />
          </motion.button>

          <motion.div
            initial={{ opacity: 0, y: 20 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 20 }}
            transition={{ delay: 0.15 }}
            className="absolute bottom-8 left-1/2 -translate-x-1/2 z-10 flex items-center gap-4 pl-4 pr-6 py-3 bg-[var(--color-surface)]/80 backdrop-blur-md rounded-2xl border border-[var(--color-border-strong)]/50"
          >
            <Avatar className="w-12 h-12 shadow-lg">
              <AvatarImage src={profile.avatarUrl} alt={profile.displayName} />
              <AvatarFallback className="text-sm font-bold text-[var(--color-text-primary)] bg-[var(--color-surface-hover)]">
                {profile.displayName?.slice(0, 2)?.toUpperCase() || "RB"}
              </AvatarFallback>
            </Avatar>
            <div>
              <div className="text-lg font-bold text-[var(--color-text-primary)]">
                {profile.displayName}
              </div>
              <div className="text-sm text-[var(--color-text-secondary)]">
                @{profile.username}
              </div>
            </div>
          </motion.div>

          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ delay: 0.2 }}
            className="absolute top-8 left-1/2 -translate-x-1/2 z-10 text-[var(--color-text-muted)] text-sm font-medium"
          >
            Drag to rotate • Scroll to zoom • ESC or click anywhere to close
          </motion.div>

          <motion.div
            initial={{ opacity: 0, scale: 0.8 }}
            animate={{ opacity: 1, scale: 1 }}
            exit={{ opacity: 0, scale: 0.8 }}
            transition={{ type: "spring", stiffness: 200, damping: 25 }}
            className="relative w-[80vw] h-[80vh] max-w-[1200px] max-h-[900px] mx-auto flex items-center justify-center"
            onClick={(e) => e.stopPropagation()}
            onContextMenu={(e) => e.preventDefault()}
          >
            {shouldMount3D && (
              <Suspense fallback={null}>
                <Avatar3DThumbnail
                  userId={userId.toString()}
                  cookie={cookie}
                  className="w-full h-full drop-shadow-[0_40px_100px_rgba(0,0,0,0.8)]"
                  autoRotateSpeed={0.002}
                  cameraDistanceFactor={1.6}
                  manualRotationEnabled={true}
                  manualZoomEnabled={true}
                  manualPanEnabled={true}
                  manualZoomLimits={{ min: 4, max: 30 }}
                  manualRotationSensitivity={0.006}
                  verticalOffset={0.5}
                />
              </Suspense>
            )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
};
