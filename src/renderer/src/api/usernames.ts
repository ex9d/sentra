import { z } from "zod";
import { request } from "./transport";
export type UsernameResult = {
  username: string;
  status: "available" | "taken" | "rejected";
  message: string;
};
export function parseUsernameCandidates(text: string): string[] {
  if (text.length > 16384)
    throw new Error("Enter at most 20 usernames in a small text file");
  const usernames = [...new Set(text.split(/[\s,;]+/).filter(Boolean))];
  if (!usernames.length || usernames.length > 20)
    throw new Error("Enter between 1 and 20 usernames");
  if (usernames.some((username) => !/^[a-zA-Z0-9_]{3,20}$/.test(username)))
    throw new Error("Use 3–20 letters, digits, or underscores per username");
  return usernames;
}
export function validateBirthday(birthday: string, now = new Date()): void {
  const parsed = new Date(`${birthday}T00:00:00.000Z`);
  if (
    !/^\d{4}-\d{2}-\d{2}$/.test(birthday) ||
    !Number.isFinite(parsed.getTime()) ||
    parsed.toISOString().slice(0, 10) !== birthday ||
    birthday < "1900-01-01" ||
    birthday > now.toISOString().slice(0, 10)
  ) {
    throw new Error("Enter your actual date of birth");
  }
}
export async function checkUsername(
  username: string,
  birthday: string,
): Promise<UsernameResult> {
  parseUsernameCandidates(username);
  validateBirthday(birthday);
  const parameters = new URLSearchParams({
    Username: username,
    Birthday: `${birthday}T00:00:00.000Z`,
    Context: "Signup",
  });
  const result = await request(
    z.object({ code: z.number(), message: z.string().optional() }),
    { url: `https://auth.roblox.com/v1/usernames/validate?${parameters}` },
  );
  return {
    username,
    status:
      result.code === 0
        ? "available"
        : result.code === 1
          ? "taken"
          : "rejected",
    message: result.message ?? `Validation code ${result.code}`,
  };
}
