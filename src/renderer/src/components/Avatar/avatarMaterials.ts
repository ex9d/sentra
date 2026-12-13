import { nativeFetch } from "@renderer/api/transport";
import * as THREE from "three";

export function hashToServer(hash: string): number {
  let server = 31;
  for (const character of hash) server ^= character.charCodeAt(0);
  return server % 8;
}

export function avatarCdnUrl(reference: string): string {
  return /^https?:\/\//.test(reference)
    ? reference
    : `https://t${hashToServer(reference)}.rbxcdn.com/${reference}`;
}

async function loadTexture(reference: string): Promise<THREE.Texture> {
  const response = await nativeFetch(avatarCdnUrl(reference));
  if (!response.ok)
    throw new Error(`Avatar texture request failed: ${response.status}`);
  const blobUrl = URL.createObjectURL(await response.blob());
  try {
    const texture = await new THREE.TextureLoader().loadAsync(blobUrl);
    texture.flipY = true;
    texture.colorSpace = THREE.SRGBColorSpace;
    return texture;
  } finally {
    URL.revokeObjectURL(blobUrl);
  }
}

export function disposeMaterials(materials: Iterable<THREE.Material>): void {
  const textures = new Set<THREE.Texture>();
  for (const material of new Set(materials)) {
    const texture = (material as THREE.MeshStandardMaterial).map;
    if (texture) textures.add(texture);
    material.dispose();
  }
  for (const texture of textures) texture.dispose();
}

export async function buildMaterialMap(
  text: string,
): Promise<Record<string, THREE.MeshStandardMaterial>> {
  const materials: Record<string, THREE.MeshStandardMaterial> =
    Object.create(null);
  const textures = new Map<string, Promise<THREE.Texture>>();
  const pending: Promise<void>[] = [];
  let material: THREE.MeshStandardMaterial | undefined;
  for (const line of text.split(/\r?\n/)) {
    const [property, ...values] = line.trim().split(/\s+/);
    if (property === "newmtl" && values.length) {
      const name = values.join(" ");
      material = materials[name] ??= new THREE.MeshStandardMaterial({
        name,
        metalness: 0,
        roughness: 1,
        alphaTest: 0.5,
      });
    } else if (material && property === "Kd" && values.length >= 3) {
      const channels = values.slice(0, 3).map(Number);
      if (channels.every(Number.isFinite)) {
        material.color.setRGB(
          channels[0],
          channels[1],
          channels[2],
          THREE.SRGBColorSpace,
        );
      }
    } else if (material && property === "map_Kd" && values.length) {
      const target = material;
      const reference = values.at(-1)!;
      let texture = textures.get(reference);
      if (!texture) {
        texture = loadTexture(reference);
        textures.set(reference, texture);
      }
      pending.push(
        texture.then((loaded) => {
          target.map = loaded;
          // Match the original viewer's textured material appearance.
          target.color.setHex(0xffffff);
          target.metalness = 0.1;
          target.roughness = 0.8;
          target.opacity = 1;
          target.transparent = false;
        }),
      );
    } else if (material && property === "d") {
      const opacity = Number(values[0]);
      if (Number.isFinite(opacity)) {
        material.opacity = THREE.MathUtils.clamp(opacity, 0, 1);
        material.transparent = material.opacity < 1;
      }
    }
  }
  const results = await Promise.allSettled(pending);
  const failure = results.find((result) => result.status === "rejected");
  if (failure?.status === "rejected") {
    disposeMaterials(Object.values(materials));
    throw new Error(
      "Could not load the avatar textures. Please retry the 3D preview.",
      {
        cause: failure.reason,
      },
    );
  }
  return materials;
}
