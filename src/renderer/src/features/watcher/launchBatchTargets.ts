import { api } from "@renderer/api";

const JOB_ID = /^[\da-f]{8}-[\da-f]{4}-[\da-f]{4}-[\da-f]{4}-[\da-f]{12}$/i;

export async function findBatchServers(
  placeId: number,
  count: number,
  mode: "same" | "separate",
  cancelled: () => boolean,
): Promise<string[] | null> {
  const jobs = new Set<string>();
  const seenCursors = new Set<string>();
  let cursor: string | undefined;

  for (let page = 0; page < 3; page++) {
    if (cancelled()) return null;
    const result = await api.getGameServers(placeId, cursor, 100, "Asc", true);
    if (cancelled()) return null;

    for (const server of result.data) {
      const openSlots = server.maxPlayers - server.playing;
      if (server.playing < 0 || openSlots < 1 || !JOB_ID.test(server.id))
        continue;
      const job = server.id.toLowerCase();
      if (mode === "same") {
        if (openSlots >= count) return Array<string>(count).fill(job);
        continue;
      }
      jobs.add(job);
      if (jobs.size === count) return [...jobs];
    }

    const next = result.nextPageCursor;
    if (!next || seenCursors.has(next)) break;
    seenCursors.add(next);
    cursor = next;
  }

  if (mode === "same") {
    throw new Error(
      `No public server had room for ${count} accounts. Select fewer accounts or turn off Same public server.`,
    );
  }
  throw new Error(
    `Found ${jobs.size} open public servers for ${count} accounts. Select fewer accounts or turn off Separate public servers.`,
  );
}
