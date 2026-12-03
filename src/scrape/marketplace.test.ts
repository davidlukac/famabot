import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSearchUrl, looksRedirected, orderByFeedPosition } from "./marketplace.js";
import type { RawListing, Search } from "../types.js";

function search(overrides: Partial<Search> = {}): Search {
  return {
    key: "test",
    query: "",
    category: "propertyrentals",
    enabled: true,
    fetchDetails: true,
    criteria: {
      mustHaves: [],
      niceToHaves: [],
      dealBreakers: [],
    },
    ...overrides,
  } as Search;
}

test("buildSearchUrl: coordinate form when lat/lng are set", () => {
  const url = new URL(
    buildSearchUrl(
      search({
        criteria: { ...search().criteria, lat: 49.13, lng: -122.31, radiusKm: 30 },
      }),
    ),
  );
  assert.equal(url.pathname, "/marketplace/category/propertyrentals");
  assert.equal(url.searchParams.get("latitude"), "49.1300");
  assert.equal(url.searchParams.get("longitude"), "-122.3100");
  assert.equal(url.searchParams.get("radius"), "30");
});

test("buildSearchUrl: falls back to a city-slug path without lat/lng", () => {
  const url = new URL(
    buildSearchUrl(
      search({ criteria: { ...search().criteria, location: "Berlin, Germany" } }),
    ),
  );
  assert.equal(url.pathname, "/marketplace/berlin/propertyrentals");
  assert.equal(url.searchParams.has("latitude"), false);
});

test("buildSearchUrl: bedroom filters only apply to property* categories", () => {
  const withBeds = { ...search().criteria, minBedrooms: 2, maxBedrooms: 3 };
  const rentals = new URL(buildSearchUrl(search({ criteria: withBeds })));
  assert.equal(rentals.searchParams.get("minBedrooms"), "2");
  assert.equal(rentals.searchParams.get("maxBedrooms"), "3");

  const vehicles = new URL(
    buildSearchUrl(search({ category: "vehicles", criteria: withBeds })),
  );
  assert.equal(vehicles.searchParams.has("minBedrooms"), false);
});

test("buildSearchUrl: year filters only apply to the vehicles category", () => {
  const withYears = { ...search().criteria, minYear: 2005, maxYear: 2015 };
  const vehicles = new URL(
    buildSearchUrl(search({ category: "vehicles", criteria: withYears })),
  );
  assert.equal(vehicles.searchParams.get("minYear"), "2005");
  assert.equal(vehicles.searchParams.get("maxYear"), "2015");

  const rentals = new URL(buildSearchUrl(search({ criteria: withYears })));
  assert.equal(rentals.searchParams.has("minYear"), false);
});

test("buildSearchUrl: sorts newest-first on category browse but not on text search", () => {
  // Verified live: sortBy=creation_time_descend on /marketplace/search drags
  // "Just listed" unrelated items into the scroll — FB's default relevance
  // ranking is far more on-topic (21-22/25 vs ~15/25 cards).
  const browse = new URL(buildSearchUrl(search()));
  assert.equal(browse.searchParams.get("sortBy"), "creation_time_descend");

  const searched = new URL(buildSearchUrl(search({ query: "house for rent" })));
  assert.equal(searched.searchParams.has("sortBy"), false);
  assert.equal(searched.searchParams.get("query"), "house for rent");
});

test("buildSearchUrl: a query moves the search onto /marketplace/search", () => {
  // FB silently ignores `query` on /category/<cat> — verified live: the
  // category path returned a generic vehicle feed (0/20 on-topic), while
  // /marketplace/search returned actual matches (15/15).
  const url = new URL(
    buildSearchUrl(
      search({
        query: "Chevrolet Silverado 1500",
        category: "vehicles",
        criteria: {
          ...search().criteria,
          lat: 49.22,
          lng: -122.6,
          minYear: 2020,
        },
      }),
    ),
  );
  assert.equal(url.pathname, "/marketplace/search");
  assert.equal(url.searchParams.get("latitude"), "49.2200");
});

test("buildSearchUrl: dedicated filters and sortBy are dropped on /marketplace/search", () => {
  // Verified live: price/year params on /search don't tighten results, they
  // trigger feed padding — FB fills the scroll with unrelated items that
  // merely fit the constraints. The rubric enforces them at eval instead.
  const url = new URL(
    buildSearchUrl(
      search({
        query: "gaming PC",
        category: "electronics",
        criteria: {
          ...search().criteria,
          lat: 49.28,
          lng: -122.79,
          minPrice: 500,
          maxPrice: 1200,
          maxAgeDays: 7,
        },
      }),
    ),
  );
  assert.equal(url.pathname, "/marketplace/search");
  assert.equal(url.searchParams.has("minPrice"), false);
  assert.equal(url.searchParams.has("maxPrice"), false);
  assert.equal(url.searchParams.get("daysSinceListed"), "7");
  assert.equal(url.searchParams.get("query"), "gaming PC");
});

test("buildSearchUrl: criteria.exactMatch drives the exact= param", () => {
  const loose = new URL(buildSearchUrl(search({ query: "gaming PC" })));
  assert.equal(loose.searchParams.get("exact"), "false");

  const exact = new URL(
    buildSearchUrl(
      search({
        query: "gaming PC",
        criteria: { ...search().criteria, exactMatch: true },
      }),
    ),
  );
  assert.equal(exact.searchParams.get("exact"), "true");
});

test("buildSearchUrl: no query stays on the category path", () => {
  const url = new URL(
    buildSearchUrl(
      search({
        category: "vehicles",
        criteria: { ...search().criteria, lat: 49.22, lng: -122.6 },
      }),
    ),
  );
  assert.equal(url.pathname, "/marketplace/category/vehicles");
});

test("buildSearchUrl: slug form uses /<city>/search for a query", () => {
  const url = new URL(
    buildSearchUrl(
      search({
        query: "2 bedroom apartment",
        criteria: { ...search().criteria, location: "Berlin, Germany" },
      }),
    ),
  );
  assert.equal(url.pathname, "/marketplace/berlin/search");
});

test("buildSearchUrl: maxAgeDays snaps to FB's 1/7/30-day buckets", () => {
  const cases: [number, string][] = [
    [1, "1"],
    [3, "7"],
    [7, "7"],
    [20, "30"],
    [90, "30"],
  ];
  for (const [days, bucket] of cases) {
    const url = new URL(
      buildSearchUrl(search({ criteria: { ...search().criteria, maxAgeDays: days } })),
    );
    assert.equal(url.searchParams.get("daysSinceListed"), bucket, `days=${days}`);
  }
});

test("orderByFeedPosition: rendered-grid order wins; unseen nodes keep harvest order at tail", () => {
  // GraphQL payloads also carry sponsored/"similar items"/padding nodes that
  // never appear in the result grid — DOM order is the UI's relevance order,
  // so harvested ids not present there sink to the tail.
  const mk = (fbId: string): RawListing => ({
    fbId,
    url: `https://www.facebook.com/marketplace/item/${fbId}/`,
    title: null,
    price: null,
    currency: null,
    location: null,
    imageUrl: null,
    postedAt: null,
    description: null,
    raw: null,
  });
  const out = orderByFeedPosition(
    [mk("111"), mk("222"), mk("333"), mk("444")],
    ["333", "111"],
  );
  assert.deepEqual(
    out.map((l) => l.fbId),
    ["333", "111", "222", "444"],
  );
  // empty DOM snapshot → original order untouched
  assert.deepEqual(
    orderByFeedPosition([mk("111"), mk("222")], []).map((l) => l.fbId),
    ["111", "222"],
  );
});

test("looksRedirected: coordinate search silently downgraded to a generic page", () => {
  const requested =
    "https://www.facebook.com/marketplace/category/propertyrentals?latitude=49.13&longitude=-122.31";
  const landed = "https://www.facebook.com/marketplace/category/propertyrentals";
  assert.equal(looksRedirected(requested, landed), true);
});

test("looksRedirected: slug search bounced to /marketplace/category/", () => {
  const requested =
    "https://www.facebook.com/marketplace/berlin/propertyrentals?query=x";
  const landed = "https://www.facebook.com/marketplace/category/propertyrentals";
  assert.equal(looksRedirected(requested, landed), true);
});

test("looksRedirected: false when FB honoured the request", () => {
  const requested =
    "https://www.facebook.com/marketplace/category/propertyrentals?latitude=49.13&longitude=-122.31";
  const landed = requested;
  assert.equal(looksRedirected(requested, landed), false);
});
