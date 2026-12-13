import { api } from "@renderer/api";
import { Account } from "@renderer/types";
import { useLayoutEffect, useRef, useState } from "react";
interface UseTryOnResult {
  isTryingOn: boolean;
  tryOnLoading: boolean;
  tryOnImageUrl: string | null;
  tryOnManifestUrl: string | null;
  handleTryOn: () => Promise<void>;
  handleRevertTryOn: () => void;
}
export function useTryOn(
  currentAssetId: number | null,
  account: Account | null,
): UseTryOnResult {
  const [isTryingOn, setIsTryingOn] = useState(false);
  const [tryOnLoading, setTryOnLoading] = useState(false);
  const [tryOnImageUrl, setTryOnImageUrl] = useState<string | null>(null);
  const [tryOnManifestUrl, setTryOnManifestUrl] = useState<string | null>(null);
  const generation = useRef(0);
  const mounted = useRef(false);
  const accountId = account?.id;
  const cookie = account?.cookie;
  const accountUserId = account?.userId;
  const current = useRef({ currentAssetId, accountId, cookie, accountUserId });
  current.current = { currentAssetId, accountId, cookie, accountUserId };
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      generation.current += 1;
    };
  }, []);
  useLayoutEffect(() => {
    generation.current += 1;
    setIsTryingOn(false);
    setTryOnLoading(false);
    setTryOnImageUrl(null);
    setTryOnManifestUrl(null);
  }, [currentAssetId, accountId, cookie, accountUserId]);
  const handleTryOn = async () => {
    const target = current.current;
    const operation = ++generation.current;
    const isCurrent = () =>
      mounted.current &&
      operation === generation.current &&
      current.current.currentAssetId === target.currentAssetId &&
      current.current.accountId === target.accountId &&
      current.current.cookie === target.cookie &&
      current.current.accountUserId === target.accountUserId;
    if (!isCurrent()) return;
    setTryOnLoading(false);
    setTryOnImageUrl(null);
    setTryOnManifestUrl(null);
    setIsTryingOn(false);
    if (!target.cookie || !target.currentAssetId || !target.accountUserId) {
      console.error("[useTryOn] Missing required data", {
        cookie: !!target.cookie,
        assetId: target.currentAssetId,
        userId: target.accountUserId,
      });
      return;
    }
    const userId = Number(target.accountUserId);
    if (!Number.isSafeInteger(userId) || userId <= 0) {
      console.error("[useTryOn] Invalid userId", target.accountUserId);
      return;
    }
    setTryOnLoading(true);
    try {
      const result = await api.renderAvatarPreview(
        target.cookie,
        userId,
        target.currentAssetId,
      );
      if (!isCurrent()) return;
      if (result.imageUrl) {
        const imageUrlStr = result.imageUrl;
        let renderType = result.renderType;
        if (!renderType) {
          const normalized = imageUrlStr.toLowerCase();
          renderType =
            normalized.endsWith(".json") ||
            normalized.includes(".json?") ||
            normalized.includes("avatar-3d") ||
            normalized.includes("thumbnail-3d") ||
            normalized.includes("/manifest")
              ? "3d"
              : "2d";
        }
        if (renderType === "3d") {
          setTryOnManifestUrl(imageUrlStr);
          setTryOnImageUrl(null);
        } else {
          setTryOnImageUrl(imageUrlStr);
          setTryOnManifestUrl(null);
        }
        setIsTryingOn(true);
      } else {
        console.error("[useTryOn] No imageUrl in result:", result);
      }
    } catch (err) {
      if (!isCurrent()) return;
      console.error("[useTryOn] Failed to generate try-on preview:", err);
      const errorMsg = (err as Error)?.message || "Try-on failed";
      if (errorMsg.includes("timeout") || errorMsg.includes("timed out")) {
        console.warn(
          "[useTryOn] Try-on timed out - Roblox API was slow. Try again.",
        );
      }
    } finally {
      if (isCurrent()) setTryOnLoading(false);
    }
  };
  const handleRevertTryOn = () => {
    generation.current += 1;
    if (!mounted.current) return;
    setIsTryingOn(false);
    setTryOnLoading(false);
    setTryOnImageUrl(null);
    setTryOnManifestUrl(null);
  };
  return {
    isTryingOn,
    tryOnLoading,
    tryOnImageUrl,
    tryOnManifestUrl,
    handleTryOn,
    handleRevertTryOn,
  };
}
