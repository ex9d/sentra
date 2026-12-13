import { Box3, Vector3, type Mesh, type Object3D } from "three";
import { OBJLoader } from "three/examples/jsm/loaders/OBJLoader.js";
import type { SerializedObject } from "./avatar3DUtils";
export function parseObj(text: string): SerializedObject {
  if (text.length > 16 * 1024 * 1024)
    throw new Error("The avatar model exceeds the safe parsing limit");
  const object = new OBJLoader().parse(text);
  const center = new Box3().setFromObject(object).getCenter(new Vector3());
  function serialize(object: Object3D): SerializedObject {
    if ((object as Mesh).isMesh) {
      const mesh = object as Mesh;
      const geometry = mesh.geometry;
      geometry.translate(-center.x, -center.y, -center.z);
      const materials = Array.isArray(mesh.material)
        ? mesh.material
        : [mesh.material];
      return {
        type: "Mesh",
        name: mesh.name,
        materialNames: materials.map((material) => material.name),
        geometry: {
          position: geometry.attributes.position.array as Float32Array,
          normal: (geometry.attributes.normal?.array as Float32Array) ?? null,
          uv: (geometry.attributes.uv?.array as Float32Array) ?? null,
          index: (geometry.index?.array as Uint16Array | Uint32Array) ?? null,
          groups: geometry.groups.map((group) => ({ ...group })),
        },
      };
    }
    return {
      type: "Group",
      name: object.name,
      children: object.children.map(serialize),
    };
  }
  return serialize(object);
}
