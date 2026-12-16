import "server-only";

/**
 * A per-user brake on chat turns, in memory. One container serves ai.sera.cx,
 * so this is enough for launch; move it to Redis if the app runs on several.
 */
const WINDOW_MS = 10 * 60 * 1000;
const MAX_TURNS = Number(process.env.CHAT_TURNS_PER_10_MIN ?? 40);
const seen = new Map<string, number[]>();

export function allowTurn(userId: string, now = Date.now()): boolean {
  const recent = (seen.get(userId) ?? []).filter((t) => now - t < WINDOW_MS);
  if (recent.length >= MAX_TURNS) {
    seen.set(userId, recent);
    return false;
  }
  recent.push(now);
  seen.set(userId, recent);
  if (seen.size > 10_000) {
    for (const [k, v] of seen) if (!v.some((t) => now - t < WINDOW_MS)) seen.delete(k);
  }
  return true;
}
