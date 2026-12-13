import { api } from "@renderer/api";
import { nativeFetch } from "@renderer/api/transport";
import * as THREE from "three";
import { parseObjOffThread } from "./objWorkerClient";
import {
  avatarCdnUrl,
  buildMaterialMap,
  disposeMaterials,
} from "./avatarMaterials";
export type SerializedMesh = {
  type: "Mesh";
  name: string;
  geometry: {
    position: Float32Array;
    normal: Float32Array | null;
    uv: Float32Array | null;
    index: Uint16Array | Uint32Array | null;
    groups: { start: number; count: number; materialIndex?: number }[];
  };
  materialNames: string[];
};
export type SerializedGroup = {
  type: "Group";
  name: string;
  children: SerializedObject[];
};
export type SerializedObject = SerializedMesh | SerializedGroup;
export const dispose3DObject = (object: THREE.Object3D | null) => {
  if (!object) return;
  const geometries = new Set<THREE.BufferGeometry>();
  const materials = new Set<THREE.Material>(
    object.userData.avatarMaterials ?? [],
  );
  object.traverse((child) => {
    if (!(child instanceof THREE.Mesh)) return;
    geometries.add(child.geometry);
    for (const material of Array.isArray(child.material)
      ? child.material
      : [child.material]) {
      materials.add(material);
    }
  });
  for (const geometry of geometries) geometry.dispose();
  disposeMaterials(materials);
};
export const disposeAvatarObject = dispose3DObject;
export type ObjectType = "avatar" | "asset";
interface Load3DObjectOptions {
  type: ObjectType;
  id: string | number;
  cookie: string;
  objectName?: string;
}
const fetchManifestUrl = async (
  type: ObjectType,
  id: string | number,
  cookie: string,
): Promise<string> => {
  if (type === "avatar") {
    const result = await api.getAvatar3DManifest(cookie, id);
    if (result.state === "Pending" || result.state === "InReview") {
      throw new Error(`Thumbnail ${result.state.toLowerCase()}`);
    }
    if (!result.imageUrl) {
      throw new Error("Thumbnail not ready");
    }
    return result.imageUrl;
  } else {
    const result = await api.getAsset3DManifest(cookie, id);
    return result.imageUrl;
  }
};
const reconstructObject = (
  data: SerializedObject,
  materials: Record<string, THREE.MeshStandardMaterial>,
): THREE.Object3D => {
  if (data.type === "Mesh") {
    const meshData = data as SerializedMesh;
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute(
      "position",
      new THREE.BufferAttribute(meshData.geometry.position, 3),
    );
    if (meshData.geometry.normal) {
      geometry.setAttribute(
        "normal",
        new THREE.BufferAttribute(meshData.geometry.normal, 3),
      );
    }
    if (meshData.geometry.uv) {
      geometry.setAttribute(
        "uv",
        new THREE.BufferAttribute(meshData.geometry.uv, 2),
      );
    }
    if (meshData.geometry.index) {
      geometry.setIndex(new THREE.BufferAttribute(meshData.geometry.index, 1));
    }
    for (const group of meshData.geometry.groups) {
      geometry.addGroup(group.start, group.count, group.materialIndex);
    }
    const meshMaterials = meshData.materialNames.map(
      (name) => materials[name] ?? Object.values(materials)[0],
    );
    const mesh = new THREE.Mesh(
      geometry,
      meshMaterials.length === 1 ? meshMaterials[0] : meshMaterials,
    );
    mesh.name = meshData.name;
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    return mesh;
  } else {
    const groupData = data as SerializedGroup;
    const group = new THREE.Group();
    group.name = groupData.name;
    groupData.children.forEach((child) =>
      group.add(reconstructObject(child, materials)),
    );
    return group;
  }
};
const loadFromManifest = async (
  manifestUrl: string,
  objectName: string,
): Promise<THREE.Object3D> => {
  const manifestResponse = await nativeFetch(manifestUrl);
  if (!manifestResponse.ok)
    throw new Error(`Failed to fetch manifest: ${manifestResponse.status}`);
  const manifest = await manifestResponse.json();
  const resolveField = (val: any): string | null => {
    if (!val) return null;
    if (typeof val === "string") return val;
    if (typeof val === "object") {
      if (typeof val.hash === "string") return val.hash;
      if (typeof val.url === "string") return val.url;
    }
    return null;
  };
  const mtlVal =
    resolveField(manifest.mtl) ||
    resolveField(manifest.mtlHash) ||
    resolveField(manifest.material);
  const objVal =
    resolveField(manifest.obj) ||
    resolveField(manifest.objHash) ||
    resolveField(manifest.object);
  if (!mtlVal || !objVal)
    throw new Error("MTL or OBJ hash missing in manifest.");
  const mtlUrl = avatarCdnUrl(mtlVal);
  const objUrl = avatarCdnUrl(objVal);
  const mtlTextResponse = await nativeFetch(mtlUrl);
  if (!mtlTextResponse.ok)
    throw new Error(`Failed to load MTL: ${mtlTextResponse.status}`);
  const mtlText = await mtlTextResponse.text();
  const objTextResponse = await nativeFetch(objUrl);
  if (!objTextResponse.ok)
    throw new Error(`Failed to load OBJ: ${objTextResponse.status}`);
  const objText = await objTextResponse.text();
  const resultValue = await parseObjOffThread(objText);
  const materialMap = await buildMaterialMap(mtlText);
  if (!Object.keys(materialMap).length)
    throw new Error("No avatar materials were returned");
  const object = reconstructObject(resultValue, materialMap);
  object.userData.avatarMaterials = Object.values(materialMap);
  object.name = objectName;
  object.position.set(0, 0, 0);
  object.rotation.y = Math.PI;
  return object;
};
export const load3DObject = async ({
  type,
  id,
  cookie,
  objectName,
}: Load3DObjectOptions): Promise<THREE.Object3D> => {
  const name = objectName || `${type}_${id}`;
  const manifestUrl = await fetchManifestUrl(type, id, cookie);
  return loadFromManifest(manifestUrl, name);
};
export const load3DObjectFromUrl = async (
  manifestUrl: string,
  objectName: string = "3d_object",
): Promise<THREE.Object3D> => {
  return loadFromManifest(manifestUrl, objectName);
};
interface LoadAvatarOptions {
  userId: string;
  cookie: string;
  objectName?: string;
}
export const loadAvatarObject = async ({
  userId,
  cookie,
  objectName = "avatar",
}: LoadAvatarOptions) => {
  return load3DObject({ type: "avatar", id: userId, cookie, objectName });
};
export const loadAssetObject = async (
  assetId: number | string,
  cookie: string,
  objectName?: string,
) => {
  return load3DObject({ type: "asset", id: assetId, cookie, objectName });
};
