import { request } from "@renderer/api/transport";
import { z } from "zod";

const locations = new Map<string, { region: string; expires: number }>();
const pending = new Map<string, Promise<string>>();
const ttl = 15 * 60_000;

export function serverIp(address: string): string {
  const value = address.trim();
  const ip = value.startsWith("[")
    ? value.match(/^\[([^\]]+)\](?::\d{1,5})?$/)?.[1]
    : value.includes(".") && value.split(":").length === 2
      ? value.split(":")[0]
      : value;
  if (!ip || !z.ipv4().or(z.ipv6()).safeParse(ip).success) {
    throw new Error("The server did not return a valid IP address");
  }
  return ip;
}

export function lookupServerRegion(address: string): Promise<string> {
  const ip = serverIp(address);
  const cached = locations.get(ip);
  if (cached && cached.expires > Date.now())
    return Promise.resolve(cached.region);
  const existing = pending.get(ip);
  if (existing) return existing;
  const lookup = request(
    z.object({
      error: z.boolean().optional(),
      country_code: z.string().nullish(),
      region: z.string().nullish(),
    }),
    { url: `https://ipapi.co/${encodeURIComponent(ip)}/json/` },
  )
    .then((data) => {
      if (data.error || !data.country_code) {
        throw new Error("Server location is unavailable. Try again later.");
      }
      const region = `${data.country_code.toUpperCase()}, ${data.region || data.country_code}`;
      locations.delete(ip);
      locations.set(ip, { region, expires: Date.now() + ttl });
      if (locations.size > 256)
        locations.delete(locations.keys().next().value!);
      return region;
    })
    .finally(() => pending.delete(ip));
  pending.set(ip, lookup);
  return lookup;
}
