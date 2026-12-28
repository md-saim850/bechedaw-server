import { createInterface } from "node:readline/promises";
import { stdin as input, stdout as output } from "node:process";
import { ObjectId, type Document } from "mongodb";

import { connectDatabase, db, mongoClient } from "../config/database.js";
import { env } from "../config/env.js";
import {
  categoriesCollection,
  ensureCategoryIndexes,
  type CategoryDocument,
} from "../modules/categories/category.model.js";
import { browseListings } from "../modules/listings/listing.service.js";
import type {
  ListingDocument,
  SellerListingCondition,
} from "../modules/sellerListings/sellerListing.types.js";

const LISTINGS_PER_SELLER = 8;

interface SeedCategory {
  name: string;
  slug: string;
  description: string;
  image: string;
  icon: string;
}

interface ProductTemplate {
  title: string;
  description: string;
  price: number;
  condition: SellerListingCondition;
  images: [string, string];
}

interface SeedListing extends ListingDocument {
  sellerId: string;
  title: string;
  description: string;
  images: string[];
  price: number;
  originalPrice: number;
  categoryId: string;
  condition: SellerListingCondition;
  location: string;
  status: "active";
  views: number;
  isFeatured: boolean;
  isActive: boolean;
  isDeleted: boolean;
  createdAt: Date;
  updatedAt: Date;
}

interface ApprovedSeller {
  _id: ObjectId;
  name?: string;
  email?: string;
}

const ADMIN_LISTING_FIELDS = new Set([
  "_id",
  "sellerId",
  "title",
  "description",
  "images",
  "price",
  "originalPrice",
  "categoryId",
  "condition",
  "location",
  "status",
  "views",
  "isFeatured",
  "isActive",
  "isDeleted",
  "createdAt",
  "updatedAt",
]);

const NEW_CATEGORIES: SeedCategory[] = [
  {
    name: "Musical Instruments",
    slug: "musical-instruments",
    description:
      "Guitars, keyboards, drums and audio gear for musicians and music lovers.",
    image:
      "https://images.unsplash.com/photo-1511379938547-c1f69419868d?auto=format&fit=crop&w=400&q=80",
    icon: "music",
  },
  {
    name: "Toys & Games",
    slug: "toys-games",
    description:
      "Board games, building sets, puzzles and fun toys for children and adults.",
    image:
      "https://images.unsplash.com/photo-1558060370-d644479cb6f7?auto=format&fit=crop&w=400&q=80",
    icon: "puzzle",
  },
  {
    name: "Beauty & Personal Care",
    slug: "beauty-personal-care",
    description:
      "Skincare, grooming tools, hair care and personal care essentials.",
    image:
      "https://images.unsplash.com/photo-1596462502278-27bfdc403348?auto=format&fit=crop&w=400&q=80",
    icon: "sparkles",
  },
  {
    name: "Garden & Outdoor",
    slug: "garden-outdoor",
    description:
      "Camping gear, gardening supplies, outdoor furniture and patio essentials.",
    image:
      "https://images.unsplash.com/photo-1416879595882-3373a0480b5b?auto=format&fit=crop&w=400&q=80",
    icon: "trees",
  },
  {
    name: "Computers & Accessories",
    slug: "computers-accessories",
    description:
      "Laptops, monitors, keyboards, mice and other computer accessories.",
    image:
      "https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=400&q=80",
    icon: "laptop",
  },
];

const LOCATIONS = [
  "Dhanmondi, Dhaka",
  "Banani, Dhaka",
  "Gulshan, Dhaka",
  "Uttara, Dhaka",
  "Mirpur, Dhaka",
  "Mohammadpur, Dhaka",
  "Bashundhara, Dhaka",
  "Badda, Dhaka",
  "Khilgaon, Dhaka",
  "Chattogram, Bangladesh",
  "Sylhet, Bangladesh",
];

const CATEGORY_PRODUCT_TEMPLATES: Record<string, ProductTemplate[]> = {
  electronics: [
    {
      title: "Sony WH-1000XM4 Wireless Noise Cancelling Headphones",
      description:
        "Pre-owned Sony over-ear headphones in excellent condition with active noise cancellation, long battery life and the original carrying case included.",
      price: 24500,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1583394838336-acd977736f90?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Samsung Galaxy Watch 5 44mm Bluetooth",
      description:
        "Reliable everyday smartwatch with heart-rate monitoring, sleep tracking and a bright AMOLED display. Minor wear on the strap, screen is flawless.",
      price: 18500,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1546868871-7041f2a55e12?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  fashion: [
    {
      title: "Classic Blue Denim Jacket",
      description:
        "Medium-wash denim jacket with a relaxed fit, metal buttons and two chest pockets. Worn only a few times and kept in great shape.",
      price: 2800,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1521572163474-6864f9cf17ab?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1548883354-7622d03aca27?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Nike Air Max Running Shoes",
      description:
        "Lightweight running shoes with breathable mesh upper and responsive cushioning. Cleaned and ready for daily runs or casual wear.",
      price: 5500,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1549298916-b41d501d3772?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  furniture: [
    {
      title: "Solid Wood Study Desk with Drawer",
      description:
        "Compact study desk made from seasoned wood with a smooth finish and one spacious drawer. Sturdy frame with only light surface scratches.",
      price: 8500,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1518455027359-f3f8164ba6bd?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1499933374294-4584851497cc?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Three-Seater Fabric Sofa",
      description:
        "Comfortable three-seater sofa with removable cushion covers and a strong wooden frame. Perfect for a living room or family space.",
      price: 22000,
      condition: "refurbished",
      images: [
        "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1586023492125-27b2c045efd7?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  "home-appliances": [
    {
      title: "Philips 4.2L Air Fryer",
      description:
        "Family-size air fryer with rapid air technology and adjustable temperature control. Lightly used, fully cleaned and tested.",
      price: 6500,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1585515320310-259814833e62?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1556911220-bff31c812dba?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Panasonic 1.8L Electric Rice Cooker",
      description:
        "Durable electric rice cooker with keep-warm function and non-stick inner pot. Works perfectly and comes with the measuring cup.",
      price: 3200,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1585515320310-259814833e62?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1584622650111-993a426fbf0a?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  books: [
    {
      title: "Calculus Early Transcendentals Textbook",
      description:
        "Well-kept university calculus textbook with clear explanations and practice problems. A few highlighted formulas in the early chapters.",
      price: 950,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1544947950-fa07a98d237f?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1495446815901-a7297e633e8d?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Classic Fiction Paperback Collection",
      description:
        "Set of five classic novels in good reading condition with clean pages and intact covers. A great starter collection for book lovers.",
      price: 1250,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1512820790803-83ca734da794?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1495446815901-a7297e633e8d?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  sports: [
    {
      title: "English Willow Cricket Bat",
      description:
        "Full-size cricket bat with a comfortable grip and good balance. Used for one season and maintained with regular oiling.",
      price: 7800,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1517649763962-0c623066013b?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1531415074968-036ba1b575da?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Adjustable Dumbbell Set 20kg",
      description:
        "Pair of adjustable dumbbells with sturdy chrome bars and weight plates. Ideal for home workouts and strength training.",
      price: 4200,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1571019613454-1cb2f99b2d8b?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1517836357463-d25dfeac3438?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  vehicles: [
    {
      title: "Yamaha FZ-S V2 Motorcycle",
      description:
        "Well-maintained 150cc commuter motorcycle with valid registration papers, smooth engine and recently serviced brakes and tyres.",
      price: 118000,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1558981806-ec527fa84c39?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1558981359-219d6364c9c8?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Toyota Corolla 2007 Sedan",
      description:
        "Single-owner sedan with a clean interior, working AC and complete service history. Registration and insurance documents are up to date.",
      price: 1250000,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1503376780353-7e6692767b70?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  bike: [
    {
      title: "Giant Escape 3 City Bicycle",
      description:
        "Lightweight aluminium hybrid bicycle with 21 speeds, disc brakes and comfortable upright riding position. Recently tuned up.",
      price: 18500,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1485965120184-e220f721d03e?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1502744688674-c619d1586c9e?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Mountain Bike 26-Inch Alloy Frame",
      description:
        "Sturdy 26-inch mountain bike with front suspension, alloy wheels and responsive brakes. Great for city roads and light trails.",
      price: 13500,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1571068316344-75bc76f77890?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1485965120184-e220f721d03e?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  "musical-instruments": [
    {
      title: "Yamaha F310 Acoustic Guitar",
      description:
        "Full-size acoustic guitar with a warm balanced tone, comfortable neck and clean finish. Includes a padded gig bag and extra strings.",
      price: 12500,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1511379938547-c1f69419868d?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1510915361894-db8b60106cb1?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Casio CT-S300 61-Key Keyboard",
      description:
        "Portable 61-key keyboard with built-in tones, rhythms and a sustain button. Works perfectly and comes with the original power adapter.",
      price: 9800,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1520523839897-bd0b52f945a0?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1511379938547-c1f69419868d?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  "toys-games": [
    {
      title: "LEGO Classic Creative Bricks Set",
      description:
        "Large colourful building brick set with hundreds of pieces, sorted and complete. A fun creative gift for children aged 4 and above.",
      price: 3400,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1558060370-d644479cb6f7?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1587654780291-39c9404d746b?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Catan Board Game with Expansion",
      description:
        "Complete strategy board game for 3–4 players including the 5–6 player expansion. All cards, tiles and pieces are present and well kept.",
      price: 4200,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1610890716171-6b1bb98ffd09?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1606503153255-59d8b8b82176?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  "beauty-personal-care": [
    {
      title: "Philips Series 3000 Electric Shaver",
      description:
        "Rechargeable wet and dry electric shaver with comfortable flex heads. Cleaned and sanitised, includes charging cable and protective cap.",
      price: 5200,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1596462502278-27bfdc403348?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1522335789203-aabd1fc54bc9?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "The Ordinary Daily Skincare Set",
      description:
        "Three-piece skincare routine with cleanser, niacinamide serum and moisturiser. Two bottles are unopened and one was used twice.",
      price: 3900,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1571781926291-c477ebfd024b?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1596462502278-27bfdc403348?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  "garden-outdoor": [
    {
      title: "Four-Person Waterproof Camping Tent",
      description:
        "Easy-to-pitch dome tent with waterproof rainfly, mesh ventilation and carry bag. Used on two trips and stored dry indoors.",
      price: 6800,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1416879595882-3373a0480b5b?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1504280390367-361c6d9f38f4?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Outdoor Rattan Garden Chair Set",
      description:
        "Set of two weather-resistant rattan chairs with comfortable cushions and a small side table. Suitable for balconies and outdoor seating areas.",
      price: 15500,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1466692476868-aef1dfb1e735?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1585320806297-9794b3e4eeae?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
  "computers-accessories": [
    {
      title: "Dell Inspiron 15 Laptop Core i5 11th Gen",
      description:
        "Fast everyday laptop with 8GB RAM, 512GB NVMe SSD and a clean 15.6-inch Full HD display. Battery holds around four hours.",
      price: 52000,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1496181133206-80ce9b88a853?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1517336714731-489689fd1ca8?auto=format&fit=crop&w=1200&q=80",
      ],
    },
    {
      title: "Logitech MX Master 3S Wireless Mouse",
      description:
        "Ergonomic productivity mouse with silent clicks, high-precision sensor and USB-C charging. Includes dongle and original packaging.",
      price: 8200,
      condition: "like-new",
      images: [
        "https://images.unsplash.com/photo-1527814050087-3793815479db?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1587829741301-dc798b83add3?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ],
};

function toDisplayId(value: unknown): string {
  if (value instanceof ObjectId) return value.toHexString();
  return typeof value === "string" ? value : "";
}

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function getTemplatesForCategory(category: CategoryDocument): ProductTemplate[] {
  const slug = (category.slug || category.name || "").trim().toLowerCase();
  const templates = CATEGORY_PRODUCT_TEMPLATES[slug];
  if (templates && templates.length > 0) return templates;

  return [
    {
      title: `${category.name} Essential Bundle`,
      description: `Carefully checked ${category.name.toLowerCase()} item in good condition, ready for a new home.`,
      price: 4500,
      condition: "used",
      images: [
        "https://images.unsplash.com/photo-1523275335684-37898b6baf30?auto=format&fit=crop&w=1200&q=80",
        "https://images.unsplash.com/photo-1542291026-7eec264c27ff?auto=format&fit=crop&w=1200&q=80",
      ],
    },
  ];
}

function buildSeedListings(
  sellers: ApprovedSeller[],
  categories: CategoryDocument[],
  now: Date,
): SeedListing[] {
  if (categories.length === 0) {
    throw new Error("No active categories found to attach listings to");
  }

  const listings: SeedListing[] = [];

  sellers.forEach((seller, sellerIndex) => {
    for (let listingIndex = 0; listingIndex < LISTINGS_PER_SELLER; listingIndex += 1) {
      const categoryIndex =
        (sellerIndex * 3 + listingIndex) % categories.length;
      const category = categories[categoryIndex]!;
      const templates = getTemplatesForCategory(category);
      const templateIndex =
        (sellerIndex * 2 + listingIndex) % templates.length;
      const template = templates[templateIndex]!;

      const absoluteIndex = sellerIndex * LISTINGS_PER_SELLER + listingIndex;
      const daysAgo = 2 + absoluteIndex * 3;
      const createdAt = new Date(
        now.getTime() - daysAgo * 24 * 60 * 60 * 1000,
      );
      const updatedAt = new Date(
        Math.min(
          now.getTime(),
          createdAt.getTime() + 6 * 60 * 60 * 1000,
        ),
      );
      const originalPrice = Math.max(
        template.price + 100,
        Math.round((template.price * 1.18) / 100) * 100,
      );

      listings.push({
        _id: new ObjectId(),
        sellerId: seller._id.toHexString(),
        title: template.title,
        description: template.description,
        images: template.images,
        price: template.price,
        originalPrice,
        categoryId: category._id.toHexString(),
        condition: template.condition,
        location: LOCATIONS[absoluteIndex % LOCATIONS.length]!,
        status: "active",
        views: ((absoluteIndex + 1) * 37) % 420 + 15,
        isFeatured: listingIndex === 0,
        isActive: true,
        isDeleted: false,
        createdAt,
        updatedAt,
      });
    }
  });

  return listings;
}

function validateSeedListings(
  listings: SeedListing[],
  sellers: ApprovedSeller[],
  categories: CategoryDocument[],
): void {
  if (listings.length === 0) {
    throw new Error("No listings were generated");
  }

  const sellerIds = new Set(sellers.map((seller) => seller._id.toHexString()));
  const categoryIds = new Set(
    categories.map((category) => category._id.toHexString()),
  );

  for (const listing of listings) {
    if (!ObjectId.isValid(listing.sellerId) || !sellerIds.has(listing.sellerId)) {
      throw new Error(`Listing ${listing._id} has an invalid seller reference`);
    }
    if (
      !ObjectId.isValid(listing.categoryId) ||
      !categoryIds.has(listing.categoryId)
    ) {
      throw new Error(
        `Listing ${listing._id} has an invalid category reference`,
      );
    }
    if (!listing.title.trim() || !listing.description.trim()) {
      throw new Error(`Listing ${listing._id} is missing title or description`);
    }
    if (!Number.isFinite(listing.price) || listing.price <= 0) {
      throw new Error(`Listing ${listing._id} has an invalid price`);
    }
    if (listing.images.length < 2) {
      throw new Error(`Listing ${listing._id} needs multiple images`);
    }
    if (!listing.images.every((url) => /^https?:\/\//i.test(url))) {
      throw new Error(`Listing ${listing._id} has an invalid image URL`);
    }
    const unknownFields = Object.keys(listing).filter(
      (field) => !ADMIN_LISTING_FIELDS.has(field),
    );
    if (unknownFields.length > 0) {
      throw new Error(
        `Listing ${listing._id} contains unsupported fields: ${unknownFields.join(", ")}`,
      );
    }
  }
}

async function collectDatabaseSnapshot() {
  const listings = db.collection("listings");
  const users = db.collection("user");
  const orders = db.collection("orders");
  const payments = db.collection("payments");
  const wishlists = db.collection("wishlists");
  const reviews = db.collection("reviews");
  const sellerApplications = db.collection("sellerApplications");

  const [
    listingCount,
    categoryCount,
    categoryNames,
    approvedSellers,
    userCount,
    orderCount,
    ordersWithListing,
    paymentCount,
    paymentsWithListing,
    wishlistCount,
    wishlistsWithListing,
    reviewCount,
    sellerApplicationCount,
  ] = await Promise.all([
    listings.countDocuments(),
    categoriesCollection().countDocuments(),
    categoriesCollection()
      .find({}, { projection: { name: 1, slug: 1 } })
      .sort({ name: 1 })
      .toArray(),
    users
      .find({ role: "seller", sellerStatus: "approved" })
      .project<ApprovedSeller>({ _id: 1, name: 1, email: 1 })
      .sort({ _id: 1 })
      .toArray(),
    users.countDocuments(),
    orders.countDocuments(),
    orders.countDocuments({ listingId: { $exists: true, $ne: null } }),
    payments.countDocuments(),
    payments.countDocuments({ listingId: { $exists: true, $ne: null } }),
    wishlists.countDocuments(),
    wishlists.countDocuments({ listingId: { $exists: true, $ne: null } }),
    reviews.countDocuments(),
    sellerApplications.countDocuments(),
  ]);

  return {
    listingCount,
    categoryCount,
    categoryNames,
    approvedSellers,
    userCount,
    orderCount,
    ordersWithListing,
    paymentCount,
    paymentsWithListing,
    wishlistCount,
    wishlistsWithListing,
    reviewCount,
    sellerApplicationCount,
  };
}

async function confirmDeletion(listingCount: number, assumeYes: boolean) {
  if (assumeYes) {
    console.log(
      "Confirmation supplied with --yes. Proceeding with the confirmed deletion.",
    );
    return;
  }

  const rl = createInterface({ input, output });
  try {
    const answer = await rl.question(
      `Type the database name "${env.DB_NAME}" to confirm deleting ${listingCount} listing documents: `,
    );
    if (answer.trim() !== env.DB_NAME) {
      throw new Error("Confirmation did not match. Aborting without changes.");
    }
  } finally {
    rl.close();
  }
}

async function insertMissingCategories(): Promise<{
  added: string[];
  skipped: string[];
}> {
  await ensureCategoryIndexes();
  const collection = categoriesCollection();
  const added: string[] = [];
  const skipped: string[] = [];

  for (const seed of NEW_CATEGORIES) {
    const existing = await collection.findOne({
      $or: [
        { slug: seed.slug },
        {
          name: {
            $regex: `^${escapeRegex(seed.name)}$`,
            $options: "i",
          },
        },
      ],
    });

    if (existing) {
      skipped.push(seed.name);
      continue;
    }

    const now = new Date();
    const category: CategoryDocument = {
      _id: new ObjectId(),
      name: seed.name,
      slug: seed.slug,
      description: seed.description,
      image: seed.image,
      icon: seed.icon,
      isActive: true,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await collection.insertOne(category);
      added.push(seed.name);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error as { code?: unknown }).code === 11000
      ) {
        skipped.push(seed.name);
        continue;
      }
      throw error;
    }
  }

  return { added, skipped };
}

async function main() {
  const args = new Set(process.argv.slice(2));
  const assumeYes = args.has("--yes") || args.has("-y");
  const dryRun = args.has("--dry-run");

  console.log("Connecting to MongoDB...");
  await connectDatabase();
  console.log(`Target database: ${env.DB_NAME}`);

  const before = await collectDatabaseSnapshot();
  console.log(`Existing listings to remove: ${before.listingCount}`);
  console.log(
    `Existing categories: ${before.categoryCount} [${before.categoryNames
      .map((category) => category.name)
      .join(", ")}]`,
  );
  console.log(`Approved sellers available: ${before.approvedSellers.length}`);
  before.approvedSellers.forEach((seller, index) => {
    console.log(
      `  ${index + 1}. ${seller._id.toHexString()} | ${seller.name ?? "Unnamed"} | ${seller.email ?? "No email"}`,
    );
  });
  console.log("Records that will be preserved:");
  console.log(
    `  users=${before.userCount}, orders=${before.orderCount} (with listingId=${before.ordersWithListing}), payments=${before.paymentCount} (with listingId=${before.paymentsWithListing})`,
  );
  console.log(
    `  wishlists=${before.wishlistCount} (with listingId=${before.wishlistsWithListing}), reviews=${before.reviewCount}, sellerApplications=${before.sellerApplicationCount}`,
  );

  if (before.approvedSellers.length === 0) {
    throw new Error(
      "No approved sellers found. Aborting before deleting any listings.",
    );
  }

  if (dryRun) {
    const categories = await categoriesCollection()
      .find({ isActive: { $ne: false } })
      .sort({ name: 1 })
      .toArray();
    const existingNames = new Set(
      before.categoryNames.map((category) => category.name.toLowerCase()),
    );
    const newCategoryNames = NEW_CATEGORIES.filter(
      (category) => !existingNames.has(category.name.toLowerCase()),
    ).map((category) => category.name);
    const projectedCategories = [
      ...categories,
      ...newCategoryNames.map((name, index) => ({
        _id: new ObjectId(),
        name,
        slug: `dry-run-${index}`,
        isActive: true,
      })),
    ];
    const preview = buildSeedListings(
      before.approvedSellers,
      projectedCategories,
      new Date(),
    );
    validateSeedListings(preview, before.approvedSellers, projectedCategories);
    console.log(
      `\nDry run: would remove ${before.listingCount} listings, add ${newCategoryNames.length} categories [${newCategoryNames.join(", ")}], and insert ${preview.length} listings across ${projectedCategories.length} categories (${LISTINGS_PER_SELLER} per approved seller).`,
    );
    console.log("No database changes were made.");
    return;
  }

  await confirmDeletion(before.listingCount, assumeYes);

  const deleteResult = await db.collection("listings").deleteMany({});
  console.log(`Deleted ${deleteResult.deletedCount} existing listing documents.`);

  const categoryResult = await insertMissingCategories();
  console.log(
    `Categories added (${categoryResult.added.length}): ${categoryResult.added.join(", ") || "none"}`,
  );
  console.log(
    `Categories skipped as already existing (${categoryResult.skipped.length}): ${categoryResult.skipped.join(", ") || "none"}`,
  );

  const categoryCountAfterInsert = await categoriesCollection().countDocuments();

  const sellers = await db
    .collection("user")
    .find({ role: "seller", sellerStatus: "approved" })
    .project<ApprovedSeller>({ _id: 1, name: 1, email: 1 })
    .sort({ _id: 1 })
    .toArray();
  if (sellers.length === 0) {
    throw new Error("No approved sellers found after category setup.");
  }

  const categories = await categoriesCollection()
    .find({ isActive: { $ne: false } })
    .sort({ name: 1 })
    .toArray();
  if (categories.length === 0) {
    throw new Error("No active categories found to attach listings to");
  }

  const now = new Date();
  const seedListings = buildSeedListings(sellers, categories, now);
  validateSeedListings(seedListings, sellers, categories);

  await db.collection("listings").insertMany(seedListings as unknown as Document[]);
  console.log(`Inserted ${seedListings.length} dummy listings.`);

  const storedListings = await db.collection("listings").find().toArray();
  if (storedListings.length !== seedListings.length) {
    throw new Error(
      `Verification failed: expected ${seedListings.length} listings, found ${storedListings.length}`,
    );
  }

  const storedSellerIds = new Set(
    sellers.map((seller) => seller._id.toHexString()),
  );
  const categoriesById = new Map(
    categories.map((category) => [category._id.toHexString(), category]),
  );
  const categoryUsage = new Map<string, number>();
  const sellerUsage = new Map<string, number>();

  for (const listing of storedListings) {
    const sellerId = toDisplayId(listing.sellerId);
    const categoryId = toDisplayId(listing.categoryId);
    if (!storedSellerIds.has(sellerId)) {
      throw new Error(
        `Verification failed: listing ${listing._id} belongs to a non-approved seller`,
      );
    }
    const category = categoriesById.get(categoryId);
    if (!category || category.isActive === false) {
      throw new Error(
        `Verification failed: listing ${listing._id} references an invalid category`,
      );
    }
    if (!Array.isArray(listing.images) || listing.images.length < 2) {
      throw new Error(
        `Verification failed: listing ${listing._id} is missing product images`,
      );
    }
    if (listing.status !== "active" || listing.isActive === false) {
      throw new Error(
        `Verification failed: listing ${listing._id} is not active`,
      );
    }
    categoryUsage.set(category.name, (categoryUsage.get(category.name) ?? 0) + 1);
    sellerUsage.set(sellerId, (sellerUsage.get(sellerId) ?? 0) + 1);
  }

  const after = await collectDatabaseSnapshot();

  if (after.userCount !== before.userCount) {
    throw new Error("Verification failed: user collection count changed");
  }
  if (after.orderCount !== before.orderCount) {
    throw new Error("Verification failed: order collection count changed");
  }
  if (after.paymentCount !== before.paymentCount) {
    throw new Error("Verification failed: payment collection count changed");
  }
  if (after.sellerApplicationCount !== before.sellerApplicationCount) {
    throw new Error(
      "Verification failed: seller application collection count changed",
    );
  }
  if (
    after.categoryCount !==
    categoryCountAfterInsert
  ) {
    throw new Error("Verification failed: category count changed unexpectedly");
  }
  if (after.listingCount !== seedListings.length) {
    throw new Error("Verification failed: unexpected listing count");
  }

  const publicBrowse = await browseListings({ page: "1", limit: "5" });
  if (publicBrowse.items.length === 0 || publicBrowse.meta.total !== seedListings.length) {
    throw new Error(
      "Verification failed: public browse listings did not return the seeded data",
    );
  }

  console.log("\nVerification passed:");
  console.log(
    `  Listings in collection: ${after.listingCount}; public browse API total: ${publicBrowse.meta.total}`,
  );
  console.log(
    `  Approved seller references verified: ${sellerUsage.size}/${sellers.length}`,
  );
  console.log(
    `  Category references verified across ${categoryUsage.size} categories`,
  );
  console.log(
    `  Preserved users=${after.userCount}, orders=${after.orderCount}, payments=${after.paymentCount}, sellerApplications=${after.sellerApplicationCount}`,
  );

  console.log("\nExecution summary:");
  console.log(`  Target database: ${env.DB_NAME}`);
  console.log(`  Deleted listings: ${deleteResult.deletedCount}`);
  console.log(
    `  New categories added: ${categoryResult.added.length} (${categoryResult.added.join(", ") || "none"})`,
  );
  console.log(
    `  Existing categories skipped: ${categoryResult.skipped.length} (${categoryResult.skipped.join(", ") || "none"})`,
  );
  console.log(`  Approved sellers used: ${sellers.length}`);
  sellers.forEach((seller) => {
    const id = seller._id.toHexString();
    console.log(
      `    - ${seller.name ?? "Unnamed"} (${id}): ${sellerUsage.get(id) ?? 0} listings`,
    );
  });
  console.log(`  Listings inserted: ${seedListings.length}`);
  console.log("  Listings per category:");
  for (const category of categories) {
    console.log(
      `    - ${category.name}: ${categoryUsage.get(category.name) ?? 0}`,
    );
  }
  console.log(
    `  Sample listing IDs: ${seedListings
      .slice(0, 5)
      .map((listing) => listing._id.toHexString())
      .join(", ")}`,
  );
}

try {
  await main();
} catch (error) {
  console.error(
    error instanceof Error ? `Seed failed: ${error.message}` : error,
  );
  process.exitCode = 1;
} finally {
  await mongoClient.close();
}
