/**
 * Where final settle results are kept, keyed by "<network>:<intent uuid>".
 * Sera enforces single use on-chain, so losing this store cannot cause a
 * double payment; it keeps retries answering with the original result.
 */
import type { SettleResponse } from "./types.js";

export interface SettledStore {
  get(key: string): SettleResponse | undefined;
  put(key: string, res: SettleResponse): void;
}

export class MemoryStore implements SettledStore {
  private readonly m = new Map<string, SettleResponse>();
  get(key: string) {
    return this.m.get(key);
  }
  put(key: string, res: SettleResponse) {
    this.m.set(key, res);
  }
}

/** SQLite-backed store (FX_STATE_DB). better-sqlite3 is loaded only when used. */
export async function sqliteStore(path: string): Promise<SettledStore> {
  const { default: Database } = await import("better-sqlite3");
  const db = new Database(path);
  db.pragma("journal_mode = WAL");
  db.exec(
    "CREATE TABLE IF NOT EXISTS settled (key TEXT PRIMARY KEY, result TEXT NOT NULL, at INTEGER NOT NULL)",
  );
  const get = db.prepare("SELECT result FROM settled WHERE key = ?");
  const put = db.prepare("INSERT OR IGNORE INTO settled (key, result, at) VALUES (?, ?, ?)");
  return {
    get(key) {
      const row = get.get(key) as { result: string } | undefined;
      return row ? (JSON.parse(row.result) as SettleResponse) : undefined;
    },
    put(key, res) {
      put.run(key, JSON.stringify(res), Date.now());
    },
  };
}
