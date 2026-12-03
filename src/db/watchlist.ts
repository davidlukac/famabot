import { CriteriaSchema, type Search } from "../types.js";
import type { DB } from "./index.js";
import { nowIso } from "./index.js";
import { log } from "../log.js";

export interface WatchlistRow {
  search_key: string;
  query: string;
  category: string;
  fetch_details: number;
  persona: string | null;
  criteria_json: string;
  created_at: string;
}

/** kebab-case slug for a search key, derived from a query string. */
export function slugifyKey(query: string): string {
  return (
    query
      .toLowerCase()
      .normalize("NFD")
      .replace(/[̀-ͯ]/g, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-+|-+$/g, "")
      .slice(0, 48) || "search"
  );
}

export function addWatchItem(db: DB, search: Search): void {
  db.prepare(
    `INSERT INTO watchlist (search_key, query, category, fetch_details, persona, criteria_json, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(search_key) DO UPDATE SET
       query = excluded.query, category = excluded.category,
       fetch_details = excluded.fetch_details, persona = excluded.persona,
       criteria_json = excluded.criteria_json`,
  ).run(
    search.key,
    search.query,
    search.category,
    search.fetchDetails ? 1 : 0,
    search.persona ?? null,
    JSON.stringify(search.criteria),
    nowIso(),
  );
}

/** Returns true when a row was actually deleted. */
export function removeWatchItem(db: DB, searchKey: string): boolean {
  return (
    db.prepare("DELETE FROM watchlist WHERE search_key = ?").run(searchKey).changes > 0
  );
}

export function watchlistRows(db: DB): WatchlistRow[] {
  return db
    .prepare("SELECT * FROM watchlist ORDER BY created_at")
    .all() as WatchlistRow[];
}

/**
 * Watchlist rows as Search objects. A row whose criteria_json no longer parses
 * (e.g. written by an older schema) is skipped with a warning rather than
 * breaking the whole poll.
 */
export function watchlistSearches(db: DB): Search[] {
  const out: Search[] = [];
  for (const row of watchlistRows(db)) {
    try {
      const criteria = CriteriaSchema.parse(JSON.parse(row.criteria_json));
      out.push({
        key: row.search_key,
        query: row.query,
        category: row.category,
        enabled: true,
        fetchDetails: row.fetch_details !== 0,
        ...(row.persona != null && { persona: row.persona }),
        criteria,
      });
    } catch (err) {
      log.warn(
        `watchlist "${row.search_key}" skipped — stored criteria no longer parses: ${(err as Error).message}`,
      );
    }
  }
  return out;
}

/**
 * searches.yaml entries first, then watchlist entries whose keys don't
 * collide — yaml stays the source of truth when both define the same key.
 */
export function mergeSearches(yamlSearches: Search[], extra: Search[]): Search[] {
  const seen = new Set(yamlSearches.map((s) => s.key));
  return [...yamlSearches, ...extra.filter((s) => !seen.has(s.key))];
}
