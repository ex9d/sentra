import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { Model3DViewer, PreviewErrorBoundary } from "./Avatar3DThumbnail";
import { StrictMode } from "react";
const mocks = vi.hoisted(() => ({
  refetch: vi.fn().mockResolvedValue({}),
  error: new Error("Avatar thumbnail could not be loaded"),
}));
vi.mock("@renderer/features/avatar/hooks/useAvatar3DManifest", () => ({
  useAvatar3DManifest: () => ({
    data: undefined,
    error: mocks.error,
    refetch: mocks.refetch,
  }),
  useAsset3DManifest: () => ({
    data: undefined,
    error: null,
    refetch: mocks.refetch,
  }),
}));
vi.mock("./effects", () => ({
  useAssetFires: () => ({ data: [] }),
  useAssetSparkles: () => ({ data: [] }),
  AssetFireEffects: () => null,
  AssetSparklesEffects: () => null,
}));
afterEach(cleanup);
it("shows failed 3D loading and offers a real retry instead of an empty viewport", async () => {
  render(
    <Model3DViewer
      type="avatar"
      userId="123"
      cookie="sentra-account:fixture"
    />,
  );
  expect(await screen.findByRole("alert")).toHaveProperty(
    "textContent",
    "Avatar thumbnail could not be loadedRetry 3D preview",
  );
  fireEvent.click(screen.getByRole("button", { name: "Retry 3D preview" }));
  expect(mocks.refetch).toHaveBeenCalledOnce();
});
it("contains first-mount renderer failures without removing the surrounding page", () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const onError = vi.fn();
  const BrokenRenderer = () => {
    throw new Error("WebGL unavailable");
  };
  render(
    <StrictMode>
      <h1>Avatar editor</h1>
      <PreviewErrorBoundary onError={onError}>
        <BrokenRenderer />
      </PreviewErrorBoundary>
    </StrictMode>,
  );
  expect(screen.getByRole("heading", { name: "Avatar editor" })).toBeTruthy();
  expect(onError).toHaveBeenCalledWith(
    "3D rendering is unavailable. Please retry the preview.",
  );
});
