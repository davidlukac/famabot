import type { Command } from "commander";
import { loadConfig, loadSearches } from "../config.js";
import { openDb } from "../db/index.js";
import {
  addWatchItem,
  mergeSearches,
  removeWatchItem,
  slugifyKey,
  watchlistSearches,
} from "../db/watchlist.js";
import { SearchSchema } from "../types.js";

interface AddOpts {
  query: string;
  key?: string;
  copy?: string;
  category?: string;
  minPrice?: string;
  maxPrice?: string;
  minYear?: string;
  maxYear?: string;
  maxAgeDays?: string;
  location?: string;
  lat?: string;
  lng?: string;
  radius?: string;
  must?: string[];
  dealBreaker?: string[];
  nice?: string[];
  notes?: string;
  persona?: string;
  details: boolean;
}

const collect = (v: string, acc: string[]): string[] => [...acc, v];

const num = (v: string | undefined): number | undefined =>
  v == null ? undefined : Number(v);

/**
 * watchlist — saved searches managed from the CLI, stored in the DB, merged
 * into every poll/watch pass alongside searches.yaml entries. `add --copy`
 * clones an existing search's filters/persona so a "same hunt, different car"
 * item is one command.
 */
export function registerWatchlistCommands(program: Command): void {
  const wl = program
    .command("watchlist")
    .description(
      "Manage DB-stored searches (added/removed without editing searches.yaml).",
    );

  wl.command("list")
    .description("Show watchlist items.")
    .action(() => {
      const cfg = loadConfig();
      const db = openDb(cfg.dbPath);
      const items = watchlistSearches(db);
      if (items.length === 0) {
        console.log("watchlist is empty — `famabot watchlist add` to create one.");
        return;
      }
      console.table(
        items.map((s) => ({
          key: s.key,
          query: s.query,
          category: s.category,
          location: s.criteria.location ?? "",
          price:
            s.criteria.minPrice != null || s.criteria.maxPrice != null
              ? `${s.criteria.minPrice ?? ""}–${s.criteria.maxPrice ?? ""}`
              : "",
          years:
            s.criteria.minYear != null || s.criteria.maxYear != null
              ? `${s.criteria.minYear ?? ""}–${s.criteria.maxYear ?? ""}`
              : "",
          fetchDetails: s.fetchDetails,
        })),
      );
    });

  wl.command("add")
    .description("Add a saved search to the watchlist.")
    .requiredOption(
      "-q, --query <text>",
      "free text typed into the Marketplace search box",
    )
    .option("-k, --key <slug>", "unique kebab-case id (default: derived from query)")
    .option("--copy <key>", "clone filters/category/persona from this existing search")
    .option(
      "--category <slug>",
      "Marketplace category (default: vehicles, or the --copy source's)",
    )
    .option("--min-price <n>")
    .option("--max-price <n>")
    .option("--min-year <n>")
    .option("--max-year <n>")
    .option("--max-age-days <n>", "only listings posted in the last ~1/7/30 days")
    .option(
      "--location <text>",
      "location label (fallback URL slug + evaluator context)",
    )
    .option("--lat <n>", "search centre latitude")
    .option("--lng <n>", "search centre longitude")
    .option("--radius <km>", "search radius km")
    .option(
      "--must <text>",
      "hard constraint — a clear violation rejects (repeatable)",
      collect,
      [],
    )
    .option(
      "--deal-breaker <text>",
      "hard constraint — if present, rejects (repeatable)",
      collect,
      [],
    )
    .option(
      "--nice <text>",
      "soft preference — nudges the fit score (repeatable)",
      collect,
      [],
    )
    .option("--notes <text>", "free-form guidance fed to the evaluator")
    .option(
      "--persona <text>",
      "override the evaluator's system prompt for this search",
    )
    .option("--no-details", "don't open each listing for its full description")
    .action((opts: AddOpts) => {
      const cfg = loadConfig();
      const db = openDb(cfg.dbPath);

      const existing = mergeSearches(
        loadSearches(cfg.searchesPath),
        watchlistSearches(db),
      );
      const key = (opts.key ?? slugifyKey(opts.query)).trim();
      if (existing.some((s) => s.key === key)) {
        console.error(
          `search "${key}" already exists — pick another --key, or remove it first.`,
        );
        process.exit(1);
      }

      const source = opts.copy ? existing.find((s) => s.key === opts.copy) : undefined;
      if (opts.copy && !source) {
        console.error(`--copy source "${opts.copy}" not found.`);
        process.exit(1);
      }

      const criteria = {
        ...(source?.criteria ?? {}),
        ...(opts.location != null && { location: opts.location }),
        ...(opts.lat != null && { lat: num(opts.lat) }),
        ...(opts.lng != null && { lng: num(opts.lng) }),
        ...(opts.radius != null && { radiusKm: num(opts.radius) }),
        ...(opts.minPrice != null && { minPrice: num(opts.minPrice) }),
        ...(opts.maxPrice != null && { maxPrice: num(opts.maxPrice) }),
        ...(opts.minYear != null && { minYear: num(opts.minYear) }),
        ...(opts.maxYear != null && { maxYear: num(opts.maxYear) }),
        ...(opts.maxAgeDays != null && { maxAgeDays: num(opts.maxAgeDays) }),
        // Scoring rubric — each field overrides the --copy source only when
        // the corresponding flag was actually passed (empty [] means inherit).
        ...(opts.must!.length > 0 && { mustHaves: opts.must }),
        ...(opts.dealBreaker!.length > 0 && { dealBreakers: opts.dealBreaker }),
        ...(opts.nice!.length > 0 && { niceToHaves: opts.nice }),
        ...(opts.notes != null && { notes: opts.notes }),
      };

      const category = opts.category ?? source?.category ?? "vehicles";
      if (category !== "vehicles") {
        // Vehicle-year bounds are meaningless (and misleading) on any other
        // category — buildSearchUrl only emits them for `vehicles`.
        delete criteria.minYear;
        delete criteria.maxYear;
      }
      const candidate = {
        key,
        query: opts.query,
        category,
        enabled: true,
        fetchDetails: opts.details && (source?.fetchDetails ?? true),
        persona: opts.persona ?? source?.persona,
        criteria,
      };
      const parsed = SearchSchema.safeParse(candidate);
      if (!parsed.success) {
        console.error(`invalid search: ${parsed.error.message}`);
        process.exit(1);
      }

      addWatchItem(db, parsed.data);
      console.log(
        `watchlist: added "${key}" — ${parsed.data.query}` +
          (source ? ` (copied from ${source.key})` : ""),
      );
    });

  wl.command("remove")
    .description("Remove a watchlist item. Its collected listings stay in the DB.")
    .argument("<key>")
    .action((key: string) => {
      const cfg = loadConfig();
      const db = openDb(cfg.dbPath);
      if (!removeWatchItem(db, key)) {
        console.error(`no watchlist item "${key}".`);
        process.exit(1);
      }
      console.log(`watchlist: removed "${key}"`);
    });
}
