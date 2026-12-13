import { afterEach, beforeEach, expect, it, vi } from "vitest";
import {
  MeshStandardMaterial,
  SRGBColorSpace,
  Texture,
  TextureLoader,
} from "three";
import { buildMaterialMap, disposeMaterials } from "./avatarMaterials";
import { parseObj } from "./objParser";
const mocks = vi.hoisted(() => ({
  fetch: vi.fn(),
  createUrl: vi.fn(),
  revokeUrl: vi.fn(),
}));
vi.mock("@renderer/api/transport", () => ({ nativeFetch: mocks.fetch }));
beforeEach(() => {
  mocks.fetch.mockResolvedValue(
    new Response(new Uint8Array([137, 80, 78, 71]), {
      headers: { "content-type": "image/png" },
    }),
  );
  mocks.createUrl.mockReturnValue("blob:fixture-texture");
  vi.stubGlobal(
    "URL",
    class extends URL {
      static createObjectURL = mocks.createUrl;
      static revokeObjectURL = mocks.revokeUrl;
    },
  );
});
afterEach(() => vi.unstubAllGlobals());
it("retains diffuse body colors when a material has no texture", async () => {
  const materials = await buildMaterialMap("newmtl Body\nKd 1 0 0\n");
  expect(materials.Body.name).toBe("Body");
  expect(materials.Body.color.getHexString()).toBe("ff0000");
  disposeMaterials(Object.values(materials));
});
it("loads shared textures once and releases decoded object URLs", async () => {
  const texture = new Texture(document.createElement("img"));
  const load = vi
    .spyOn(TextureLoader.prototype, "loadAsync")
    .mockResolvedValue(texture);
  const materials = await buildMaterialMap(
    "newmtl Head\nmap_Kd shared-hash\nnewmtl Torso\nmap_Kd shared-hash",
  );
  expect(mocks.fetch).toHaveBeenCalledTimes(1);
  expect(load).toHaveBeenCalledOnce();
  expect(materials.Head.map).toBe(texture);
  expect(materials.Torso.map).toBe(texture);
  expect(texture.colorSpace).toBe(SRGBColorSpace);
  expect(mocks.revokeUrl).toHaveBeenCalledWith("blob:fixture-texture");
  const dispose = vi.spyOn(texture, "dispose");
  disposeMaterials(Object.values(materials));
  expect(dispose).toHaveBeenCalledOnce();
});
it("surfaces texture decoding failures instead of showing an all-gray model", async () => {
  vi.spyOn(TextureLoader.prototype, "loadAsync").mockRejectedValue(
    new Error("Invalid image"),
  );
  const dispose = vi.spyOn(MeshStandardMaterial.prototype, "dispose");
  await expect(
    buildMaterialMap("newmtl Body\nmap_Kd broken-hash"),
  ).rejects.toThrow("Could not load the avatar textures");
  expect(mocks.revokeUrl).toHaveBeenCalledWith("blob:fixture-texture");
  expect(dispose).toHaveBeenCalledOnce();
});
it("keeps material groups across the OBJ worker boundary", () => {
  const object = parseObj(
    "o Body\nv 0 0 0\nv 1 0 0\nv 0 1 0\nv 0 0 1\nusemtl Red\nf 1 2 3\nusemtl Blue\nf 1 3 4\n",
  );
  expect(object.type).toBe("Group");
  if (object.type !== "Group") throw new Error("Expected a group");
  const mesh = object.children[0];
  expect(mesh.type).toBe("Mesh");
  if (mesh.type !== "Mesh") throw new Error("Expected a mesh");
  expect(mesh.materialNames).toEqual(["Red", "Blue"]);
  expect(mesh.geometry.groups).toEqual([
    { start: 0, count: 3, materialIndex: 0 },
    { start: 3, count: 3, materialIndex: 1 },
  ]);
});
