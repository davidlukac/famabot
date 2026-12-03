import { test } from "node:test";
import assert from "node:assert/strict";
import { openDb } from "./index.js";
import {
  addWatchItem,
  mergeSearches,
  removeWatchItem,
  slugifyKey,
  watchlistSearches,
} from "./watchlist.js";
import type { Search } from "../types.js";

// One openDb for the whole file — the process-wide handle in db/index.ts means
// a second openDb(path) call would silently reuse this one.
const db = openDb(":memory:");

function search(overrides: Partial<Search> = {}): Search {
  return {
    key: "tacoma",
    query: "Toyota Tacoma",
    category: "vehicles",
    enabled: true,
    fetchDetails: true,
    criteria: {
      location: "Mission, BC",
      lat: 49.22,
      lng: -122.6,
      radiusKm: 70,
      minPrice: 30000,
      maxPrice: 50000,
      minYear: 2020,
      currency: "CAD",
      mustHaves: ["actually a Toyota Tacoma"],
      dealBreakers: ["salvage title"],
      niceToHaves: ["4x4"],
      notes: "skip 4-cyl base models",
    },
    ...overrides,
  } as Search;
}

test("addWatchItem + watchlistSearches round-trips a full Search", () => {
  addWatchItem(db, search());
  const items = watchlistSearches(db);
  assert.equal(items.length, 1);
  assert.deepEqual(items[0], { ...search(), enabled: true });
});

test("addWatchItem upserts on the same key", () => {
  addWatchItem(db, search({ query: "Toyota Tacoma TRD" }));
  const items = watchlistSearches(db);
  assert.equal(items.length, 1);
  assert.equal(items[0]!.query, "Toyota Tacoma TRD");
});

test("removeWatchItem deletes only existing rows", () => {
  assert.equal(removeWatchItem(db, "tacoma"), true);
  assert.equal(removeWatchItem(db, "tacoma"), false);
  assert.equal(watchlistSearches(db).length, 0);
});

test("watchlistSearches skips a row whose criteria_json is corrupt", () => {
  db.prepare(
    `INSERT INTO watchlist (search_key, query, category, fetch_details, persona, criteria_json, created_at)
     VALUES ('broken', 'q', 'vehicles', 1, NULL, 'not-json', '2026-01-01')`,
  ).run();
  const items = watchlistSearches(db);
  assert.equal(
    items.some((s) => s.key === "broken"),
    false,
  );
  db.prepare("DELETE FROM watchlist WHERE search_key = 'broken'").run();
});

test("mergeSearches: yaml wins on key collision, watchlist adds the rest", () => {
  const yaml = [search({ key: "silverado" }), search({ key: "tacoma" })];
  const extra = [search({ key: "tacoma" }), search({ key: "ram-1500" })];
  const merged = mergeSearches(yaml, extra);
  assert.deepEqual(
    merged.map((s) => s.key),
    ["silverado", "tacoma", "ram-1500"],
  );
});

test("slugifyKey produces kebab-case keys", () => {
  assert.equal(slugifyKey("Toyota Tacoma"), "toyota-tacoma");
  assert.equal(slugifyKey("  GMC Sierra 1500  "), "gmc-sierra-1500");
  assert.equal(slugifyKey("F-150 (4x4)!"), "f-150-4x4");
  assert.equal(slugifyKey("!!!"), "search");
});
