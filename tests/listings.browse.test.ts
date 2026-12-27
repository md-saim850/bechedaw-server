import { after, before, describe, test } from "node:test";
import assert from "node:assert/strict";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { ObjectId } from "mongodb";

// Ensure env parses cleanly before importing app modules
process.env.MONGODB_URI = "mongodb://127.0.0.1:27017/bechedaw_test";
process.env.DB_NAME = "bechedaw_test";
process.env.CLIENT_URL = "http://localhost:3000";
process.env.BETTER_AUTH_URL = "http://localhost:3000";
process.env.AUTH_ISSUER = "http://localhost:3000";
process.env.AUTH_AUDIENCE = "http://localhost:5000";
process.env.STRIPE_SECRET_KEY = "sk_test_00000000000000000000";
process.env.STRIPE_WEBHOOK_SECRET = "whsec_00000000000000000000";

const { db } = await import("../src/config/database.js");
const { default: app } = await import("../src/app.js");

type Doc = Record<string, unknown>;

function matchesCondition(docValue: unknown, condition: unknown): boolean {
  if (
    condition &&
    typeof condition === "object" &&
    !Array.isArray(condition) &&
    !(condition instanceof ObjectId) &&
    !(condition instanceof Date)
  ) {
    const ops = condition as Record<string, unknown>;
    let hasOp = false;
    for (const [op, expected] of Object.entries(ops)) {
      if (!op.startsWith("$")) continue;
      hasOp = true;
      if (op === "$in") {
        const list = expected as unknown[];
        const matched = list.some((item) =>
          item instanceof ObjectId && docValue instanceof ObjectId
            ? item.equals(docValue)
            : String(item) === String(docValue),
        );
        if (!matched) return false;
      } else if (op === "$ne") {
        if (docValue === expected) return false;
      } else if (op === "$gte") {
        if (typeof docValue !== "number" || docValue < (expected as number)) {
          return false;
        }
      } else if (op === "$lte") {
        if (typeof docValue !== "number" || docValue > (expected as number)) {
          return false;
        }
      } else if (op === "$regex") {
        const flags = typeof ops.$options === "string" ? ops.$options : "";
        const regex = new RegExp(String(expected), flags);
        if (typeof docValue !== "string" || !regex.test(docValue)) {
          return false;
        }
      } else if (op === "$options") {
        continue;
      } else {
        throw new Error(`Unsupported test operator: ${op}`);
      }
    }
    if (hasOp) return true;
  }

  if (condition instanceof ObjectId && docValue instanceof ObjectId) {
    return condition.equals(docValue);
  }
  return docValue === condition;
}

function matchesFilter(doc: Doc, filter: Doc): boolean {
  for (const [key, value] of Object.entries(filter)) {
    if (key === "$and") {
      const clauses = value as Doc[];
      if (!clauses.every((clause) => matchesFilter(doc, clause))) return false;
    } else if (key === "$or") {
      const clauses = value as Doc[];
      if (!clauses.some((clause) => matchesFilter(doc, clause))) return false;
    } else if (!matchesCondition(doc[key], value)) {
      return false;
    }
  }
  return true;
}

function compareValues(a: unknown, b: unknown): number {
  const norm = (v: unknown): number | string => {
    if (v instanceof Date) return v.getTime();
    if (v instanceof ObjectId) return v.toHexString();
    if (typeof v === "number") return v;
    if (typeof v === "boolean") return v ? 1 : 0;
    return String(v ?? "");
  };
  const na = norm(a);
  const nb = norm(b);
  if (na < nb) return -1;
  if (na > nb) return 1;
  return 0;
}

function sortDocs(docs: Doc[], sortSpec: Record<string, 1 | -1>): Doc[] {
  const entries = Object.entries(sortSpec);
  return [...docs].sort((a, b) => {
    for (const [field, dir] of entries) {
      const cmp = compareValues(a[field], b[field]);
      if (cmp !== 0) return cmp * dir;
    }
    return 0;
  });
}

const catElectronicsId = new ObjectId();
const catFurnitureId = new ObjectId();
const catBooksId = new ObjectId();
const seller1Id = new ObjectId();
const seller2Id = new ObjectId();

const seedCategories: Doc[] = [
  { _id: catElectronicsId, name: "Electronics", isActive: true },
  { _id: catFurnitureId, name: "Furniture", isActive: true },
  { _id: catBooksId, name: "Books", isActive: true },
];

const seedUsers: Doc[] = [
  {
    _id: seller1Id,
    name: "Ayesha Rahman",
    phone: "+8801700000001",
    address: "Dhanmondi, Dhaka",
    sellerStatus: "approved",
    isVerified: true,
    createdAt: new Date("2026-01-01T00:00:00Z"),
  },
  {
    _id: seller2Id,
    name: "Karim Hasan",
    phone: "+8801700000002",
    address: "Agrabad, Chattogram",
    sellerStatus: "approved",
    isVerified: true,
    createdAt: new Date("2026-01-02T00:00:00Z"),
  },
];

const baseListings: Doc[] = [
  {
    _id: new ObjectId(),
    title: "Sony Alpha Camera (Mint)",
    description: "Mirrorless camera with 50mm lens for photography",
    price: 45000,
    categoryId: catElectronicsId.toHexString(),
    condition: "like-new",
    location: "Dhaka, Dhanmondi",
    sellerId: seller1Id.toHexString(),
    status: "approved",
    isDeleted: false,
    isActive: true,
    isFeatured: true,
    views: 120,
    images: ["https://example.com/cam.jpg"],
    createdAt: new Date("2026-12-01T10:00:00Z"),
    updatedAt: new Date("2026-12-01T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Vintage DSLR Camera [Body]",
    description: "Reliable camera body for beginners in Dhaka",
    price: 18000,
    categoryId: catElectronicsId.toHexString(),
    condition: "used",
    location: "Dhaka, Uttara",
    sellerId: seller1Id.toHexString(),
    status: "active",
    isDeleted: false,
    isActive: true,
    isFeatured: false,
    views: 350,
    images: ["https://example.com/dslr.jpg"],
    createdAt: new Date("2026-12-05T10:00:00Z"),
    updatedAt: new Date("2026-12-05T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Dell XPS Laptop",
    description: "Fast ultrabook with great camera and battery",
    price: 62000,
    categoryId: catElectronicsId.toHexString(),
    condition: "refurbished",
    location: "Dhaka, Banani",
    sellerId: seller2Id.toHexString(),
    status: "approved",
    isDeleted: false,
    isActive: true,
    isFeatured: false,
    views: 85,
    images: ["https://example.com/xps.jpg"],
    createdAt: new Date("2026-12-04T10:00:00Z"),
    updatedAt: new Date("2026-12-04T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Oak Study Desk",
    description: "Solid wood desk in brand new condition",
    price: 12000,
    categoryId: catFurnitureId.toHexString(),
    condition: "new",
    location: "Chattogram, Agrabad",
    sellerId: seller2Id.toHexString(),
    status: "approved",
    isDeleted: false,
    isActive: true,
    isFeatured: true,
    views: 210,
    images: ["https://example.com/desk.jpg"],
    createdAt: new Date("2026-12-06T10:00:00Z"),
    updatedAt: new Date("2026-12-06T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Ergonomic Office Chair",
    description: "Mesh back chair with lumbar support",
    price: 9500,
    categoryId: catFurnitureId.toHexString(),
    condition: "like-new",
    location: "Dhaka, Mirpur",
    sellerId: seller1Id.toHexString(),
    status: "approved",
    isDeleted: false,
    isActive: true,
    isFeatured: false,
    views: 45,
    images: ["https://example.com/chair.jpg"],
    createdAt: new Date("2026-12-03T10:00:00Z"),
    updatedAt: new Date("2026-12-03T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Mechanical Keyboard",
    description: "Compact wireless keyboard, great for coding",
    price: 4500,
    categoryId: catElectronicsId.toHexString(),
    condition: "like-new",
    location: "Dhaka, Gulshan",
    sellerId: seller1Id.toHexString(),
    status: "approved",
    isDeleted: false,
    isActive: true,
    isFeatured: false,
    views: 15,
    images: ["https://example.com/kb.jpg"],
    createdAt: new Date("2026-12-07T10:00:00Z"),
    updatedAt: new Date("2026-12-07T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Clean Code Paperback",
    description: "Software engineering book with clean pages",
    price: 650,
    categoryId: catBooksId.toHexString(),
    condition: "used",
    location: "Sylhet, Zindabazar",
    sellerId: seller2Id.toHexString(),
    status: "approved",
    isDeleted: false,
    isActive: true,
    isFeatured: false,
    views: 90,
    images: ["https://example.com/book.jpg"],
    createdAt: new Date("2026-12-02T10:00:00Z"),
    updatedAt: new Date("2026-12-02T10:00:00Z"),
  },
  {
    _id: new ObjectId(),
    title: "Pending Hidden Camera",
    description: "Should never appear in public browse",
    price: 5000,
    categoryId: catElectronicsId.toHexString(),
    condition: "new",
    location: "Dhaka",
    sellerId: seller1Id.toHexString(),
    status: "pending",
    isDeleted: false,
    isActive: true,
    isFeatured: false,
    views: 999,
    images: [],
    createdAt: new Date("2026-12-08T10:00:00Z"),
    updatedAt: new Date("2026-12-08T10:00:00Z"),
  },
];

const recordedOps: {
  matches: Doc[];
  sorts: Record<string, 1 | -1>[];
  skips: number[];
  limits: number[];
  countFilters: Doc[];
  viewUpdates: number;
} = {
  matches: [],
  sorts: [],
  skips: [],
  limits: [],
  countFilters: [],
  viewUpdates: 0,
};

let server: Server;
let baseUrl = "";
const originalCollection = db.collection.bind(db);

function createMockDbCollection(name: string) {
  if (name === "listings") {
    return {
      createIndex: async () => "ok",
      countDocuments: async (filter: Doc) => {
        recordedOps.countFilters.push(filter);
        return baseListings.filter((doc) => matchesFilter(doc, filter)).length;
      },
      findOne: async (filter: Doc) => {
        const found = baseListings.find((doc) => matchesFilter(doc, filter));
        return found ? { ...found } : null;
      },
      updateOne: async (filter: Doc, update: Doc) => {
        const doc = baseListings.find((d) => matchesFilter(d, filter));
        if (!doc) return { modifiedCount: 0 };
        const inc = (update.$inc ?? {}) as Record<string, number>;
        if (typeof inc.views === "number") {
          doc.views = Number(doc.views ?? 0) + inc.views;
          recordedOps.viewUpdates += 1;
        }
        return { modifiedCount: 1 };
      },
      aggregate: (pipeline: Doc[]) => ({
        toArray: async () => {
          let rows = [...baseListings];
          for (const stage of pipeline) {
            if (stage.$match) {
              recordedOps.matches.push(stage.$match as Doc);
              rows = rows.filter((doc) =>
                matchesFilter(doc, stage.$match as Doc),
              );
            } else if (stage.$sort) {
              const sortSpec = stage.$sort as Record<string, 1 | -1>;
              recordedOps.sorts.push(sortSpec);
              rows = sortDocs(rows, sortSpec);
            } else if (typeof stage.$skip === "number") {
              recordedOps.skips.push(stage.$skip);
              rows = rows.slice(stage.$skip);
            } else if (typeof stage.$limit === "number") {
              recordedOps.limits.push(stage.$limit);
              rows = rows.slice(0, stage.$limit);
            } else if (stage.$lookup) {
              const lookup = stage.$lookup as { from: string; as: string };
              if (lookup.from === "categories") {
                rows = rows.map((row) => ({
                  ...row,
                  [lookup.as]: seedCategories.filter(
                    (c) => String(c._id) === String(row.categoryId),
                  ),
                }));
              } else if (lookup.from === "user") {
                rows = rows.map((row) => ({
                  ...row,
                  [lookup.as]: seedUsers.filter(
                    (u) => String(u._id) === String(row.sellerId),
                  ),
                }));
              }
            } else if (stage.$addFields) {
              rows = rows.map((row) => ({
                ...row,
                _category:
                  (row._categoryDocs as Doc[] | undefined)?.[0] ?? undefined,
                _seller:
                  (row._sellerDocs as Doc[] | undefined)?.[0] ?? undefined,
              }));
            }
          }
          return rows;
        },
      }),
    };
  }

  if (name === "categories") {
    return {
      findOne: async (filter: Doc) =>
        seedCategories.find((cat) => matchesFilter(cat, filter)) ?? null,
    };
  }

  if (name === "user") {
    return {
      findOne: async (filter: Doc) =>
        seedUsers.find((u) => matchesFilter(u, filter)) ?? null,
    };
  }

  if (name === "reviews") {
    return {
      createIndex: async () => "ok",
      aggregate: () => ({ toArray: async () => [] }),
    };
  }

  return originalCollection(name);
}

async function getJson(path: string) {
  const res = await fetch(`${baseUrl}${path}`);
  const body = (await res.json()) as {
    data?: unknown[];
    meta?: {
      page: number;
      limit: number;
      total: number;
      totalPages: number;
      hasNextPage: boolean;
      hasPreviousPage: boolean;
    };
    message?: string;
  };
  return { status: res.status, body };
}

before(async () => {
  (db as unknown as { collection: (name: string) => unknown }).collection =
    createMockDbCollection;

  server = createServer(app);
  await new Promise<void>((resolve) => {
    server.listen(0, "127.0.0.1", () => resolve());
  });
  const port = (server.address() as AddressInfo).port;
  baseUrl = `http://127.0.0.1:${port}/api`;
});

after(async () => {
  (db as unknown as { collection: (name: string) => unknown }).collection =
    originalCollection;
  await new Promise<void>((resolve) => server.close(() => resolve()));
});

describe("Public listings browse API: search, filters, sorting, pagination", () => {
  test("searches by title and description with partial case-insensitive matching", async () => {
    // Matches "Sony Alpha Camera", "Vintage DSLR Camera", and "Dell XPS Laptop" (description mentions "camera")
    const { status, body } = await getJson("/listings?q=camera");
    assert.equal(status, 200);
    const items = body.data as Array<{ title: string }>;
    assert.equal(items.length, 3);
    assert.equal(body.meta?.total, 3);
    assert.ok(items.some((i) => i.title.includes("Dell XPS Laptop")));
    assert.ok(!items.some((i) => i.title.includes("Pending Hidden Camera")));
  });

  test("escapes regex special characters and handles empty/whitespace search safely", async () => {
    const special1 = await getJson(
      `/listings?q=${encodeURIComponent("(Mint)")}`,
    );
    assert.equal(special1.status, 200);
    assert.equal((special1.body.data as unknown[]).length, 1);

    const special2 = await getJson(
      `/listings?q=${encodeURIComponent("[Body(")}`,
    );
    assert.equal(special2.status, 200);
    assert.equal((special2.body.data as unknown[]).length, 0);

    const emptyQ = await getJson("/listings?q=%20%20%20");
    assert.equal(emptyQ.status, 200);
    assert.equal(emptyQ.body.meta?.total, 7);
  });

  test("filters by categoryId, category name, condition, location, minPrice, maxPrice, and empty prices", async () => {
    const byCatId = await getJson(
      `/listings?categoryId=${catFurnitureId.toHexString()}`,
    );
    assert.equal(byCatId.status, 200);
    assert.equal(byCatId.body.meta?.total, 2);

    const byCatName = await getJson("/listings?category=books");
    assert.equal(byCatName.status, 200);
    assert.equal(byCatName.body.meta?.total, 1);

    const byMissingCat = await getJson("/listings?category=nonexistent&page=2&limit=5");
    assert.equal(byMissingCat.status, 200);
    assert.equal(byMissingCat.body.meta?.total, 0);
    assert.equal(byMissingCat.body.meta?.page, 2);
    assert.equal(byMissingCat.body.meta?.limit, 5);

    const byCondition = await getJson("/listings?condition=like-new");
    assert.equal(byCondition.status, 200);
    assert.equal(byCondition.body.meta?.total, 3);

    const byLocation = await getJson("/listings?location=dhaka");
    assert.equal(byLocation.status, 200);
    assert.equal(byLocation.body.meta?.total, 5);

    const byPriceRange = await getJson("/listings?minPrice=10000&maxPrice=50000");
    assert.equal(byPriceRange.status, 200);
    assert.equal(byPriceRange.body.meta?.total, 3);

    // Empty minPrice/maxPrice must NOT default to 0
    const emptyPrices = await getJson("/listings?minPrice=&maxPrice=");
    assert.equal(emptyPrices.status, 200);
    assert.equal(emptyPrices.body.meta?.total, 7);
  });

  test("combines search and multiple filters simultaneously", async () => {
    const params = new URLSearchParams({
      q: "camera",
      categoryId: catElectronicsId.toHexString(),
      minPrice: "15000",
      maxPrice: "50000",
      condition: "like-new",
      location: "Dhanmondi",
    });
    const { status, body } = await getJson(`/listings?${params.toString()}`);
    assert.equal(status, 200);
    const items = body.data as Array<{ title: string }>;
    assert.equal(items.length, 1);
    assert.equal(items[0].title, "Sony Alpha Camera (Mint)");
    assert.equal(body.meta?.total, 1);
  });

  test("supports all 4 sorting options: price-asc, price-desc, newest, popular", async () => {
    const asc = await getJson("/listings?sort=price-asc&limit=10");
    const ascPrices = (asc.body.data as Array<{ price: number }>).map(
      (x) => x.price,
    );
    assert.deepEqual(
      ascPrices,
      [...ascPrices].sort((a, b) => a - b),
    );

    const desc = await getJson("/listings?sort=price-desc&limit=10");
    const descPrices = (desc.body.data as Array<{ price: number }>).map(
      (x) => x.price,
    );
    assert.deepEqual(
      descPrices,
      [...descPrices].sort((a, b) => b - a),
    );

    const newest = await getJson("/listings?sort=newest&limit=10");
    const newestDates = (
      newest.body.data as Array<{ createdAt: string }>
    ).map((x) => new Date(x.createdAt).getTime());
    assert.deepEqual(
      newestDates,
      [...newestDates].sort((a, b) => b - a),
    );

    const popular = await getJson("/listings?sort=popular&limit=10");
    const popularViews = (popular.body.data as Array<{ views: number }>).map(
      (x) => x.views,
    );
    assert.deepEqual(
      popularViews,
      [...popularViews].sort((a, b) => b - a),
    );
    assert.equal(
      (popular.body.data as Array<{ title: string }>)[0].title,
      "Vintage DSLR Camera [Body]",
    );
  });

  test("paginates across multiple pages with full metadata and preserves filters", async () => {
    // 5 Dhaka listings -> with limit=2, should yield 3 pages (2, 2, 1)
    const p1 = await getJson(
      "/listings?location=Dhaka&sort=price-asc&page=1&limit=2",
    );
    const p2 = await getJson(
      "/listings?location=Dhaka&sort=price-asc&page=2&limit=2",
    );
    const p3 = await getJson(
      "/listings?location=Dhaka&sort=price-asc&page=3&limit=2",
    );

    assert.equal(p1.status, 200);
    assert.deepEqual(p1.body.meta, {
      page: 1,
      limit: 2,
      total: 5,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: false,
    });
    assert.deepEqual(p2.body.meta, {
      page: 2,
      limit: 2,
      total: 5,
      totalPages: 3,
      hasNextPage: true,
      hasPreviousPage: true,
    });
    assert.deepEqual(p3.body.meta, {
      page: 3,
      limit: 2,
      total: 5,
      totalPages: 3,
      hasNextPage: false,
      hasPreviousPage: true,
    });

    const ids = [
      ...(p1.body.data as Array<{ _id: string }>),
      ...(p2.body.data as Array<{ _id: string }>),
      ...(p3.body.data as Array<{ _id: string }>),
    ].map((x) => x._id);
    assert.equal(ids.length, 5);
    assert.equal(new Set(ids).size, 5);
  });

  test("rejects invalid query parameters with 400 safely", async () => {
    const invalidCases = [
      "/listings?page=1.5",
      "/listings?page=0",
      "/listings?page=abc",
      "/listings?limit=-2",
      "/listings?limit=2.5",
      "/listings?minPrice=-10",
      "/listings?maxPrice=abc",
      "/listings?minPrice=5000&maxPrice=1000",
      "/listings?condition=broken",
      "/listings?sort=random",
    ];
    for (const url of invalidCases) {
      const res = await getJson(url);
      assert.equal(res.status, 400, `Expected 400 for ${url}`);
    }
  });

  test("increments views on GET /listings/:id and uses MongoDB operators", async () => {
    const target = baseListings[0];
    const initialViews = Number(target.views);
    const res = await fetch(`${baseUrl}/listings/${String(target._id)}`);
    assert.equal(res.status, 200);
    const payload = (await res.json()) as { data: { views: number } };
    assert.equal(payload.data.views, initialViews + 1);
    assert.ok(recordedOps.viewUpdates >= 1);
    assert.ok(recordedOps.countFilters.length > 0);
    assert.ok(recordedOps.matches.some((m) => "$and" in m));
    assert.ok(recordedOps.sorts.length > 0);
    assert.ok(recordedOps.skips.length > 0);
    assert.ok(recordedOps.limits.length > 0);
  });
});
