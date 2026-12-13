import { invokeNative } from "./native";
import { nativeFetch, safeFetchText } from "./transport";
const safeName = (name: string) =>
  name.replace(/[^a-zA-Z0-9_-]/g, "_").slice(0, 120) || "asset";
export async function saveRemoteAsset(url: string, suggestedName: string) {
  const path = await invokeNative("file_pick", {
    purpose: "assetSave",
    suggestedName,
  });
  if (!path)
    return { success: false, canceled: true, message: "Save cancelled" };
  await invokeNative("file_download", { url, path });
  return { success: true, path };
}
export async function downloadTemplate(
  assetId: number,
  assetName: string,
  credential?: string,
) {
  const response = await nativeFetch(
    `https://assetdelivery.roblox.com/v1/asset/?id=${assetId}`,
    {
      headers: credential
        ? { cookie: `.ROBLOSECURITY=${credential}` }
        : undefined,
    },
  );
  if (!response.ok)
    throw new Error(`Cannot download asset XML (${response.status})`);
  const text = await response.text();
  if (text.length > 4 * 1024 * 1024 || /<!DOCTYPE|<!ENTITY/i.test(text))
    throw new Error("Unsafe template XML");
  const document = new DOMParser().parseFromString(text, "application/xml");
  if (document.querySelector("parsererror"))
    throw new Error("Invalid template XML");
  const template = document.querySelector(
    'Content[name="ShirtTemplate"] url, Content[name="PantsTemplate"] url',
  )?.textContent;
  if (!template)
    throw new Error("This asset does not contain a clothing template");
  const identifier = /(?:[?&]id=|rbxassetid:\/\/)(\d+)/.exec(template)?.[1];
  const url = identifier
    ? `https://assetdelivery.roblox.com/v1/asset/?id=${identifier}`
    : template;
  return saveRemoteAsset(url, `${safeName(assetName)}_template.png`);
}
function cdnUrl(reference: unknown): string {
  const value =
    typeof reference === "string"
      ? reference
      : typeof reference === "object" && reference !== null
        ? ((reference as Record<string, unknown>).hash ??
          (reference as Record<string, unknown>).url)
        : null;
  if (typeof value !== "string" || !value)
    throw new Error("Missing asset download reference");
  if (value.startsWith("https://")) return value;
  if (!/^[a-f0-9]{16,128}$/i.test(value))
    throw new Error("Invalid asset content hash");
  let server = 31;
  for (const character of value) server ^= character.charCodeAt(0);
  return `https://t${server % 8}.rbxcdn.com/${value}`;
}
export async function downloadAsset3d(
  assetId: number,
  kind: "obj" | "texture",
  assetName: string,
) {
  const thumbnail = JSON.parse(
    await safeFetchText(
      `https://thumbnails.roblox.com/v1/assets-thumbnail-3d?assetId=${assetId}`,
    ),
  );
  if (thumbnail.state !== "Completed" || typeof thumbnail.imageUrl !== "string")
    throw new Error("3D data is not available for this asset");
  const manifest = JSON.parse(await safeFetchText(thumbnail.imageUrl));
  if (kind === "obj")
    return saveRemoteAsset(
      cdnUrl(manifest.obj ?? manifest.objHash ?? manifest.object),
      `${safeName(assetName)}.obj`,
    );
  const material = await safeFetchText(
    cdnUrl(manifest.mtl ?? manifest.mtlHash ?? manifest.material),
  );
  const texture = material
    .split(/\r?\n/)
    .find((line) => /^\s*map_Kd\s/.test(line))
    ?.trim()
    .split(/\s+/)
    .at(-1);
  return saveRemoteAsset(cdnUrl(texture), `${safeName(assetName)}_texture.png`);
}
