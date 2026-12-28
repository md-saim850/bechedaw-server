import { ObjectId } from "mongodb";
import { connectDatabase, mongoClient } from "../config/database.js";
import {
  categoriesCollection,
  ensureCategoryIndexes,
  type CategoryDocument,
} from "../modules/categories/category.model.js";

interface SeedCategory {
  name: string;
  slug: string;
  description: string;
  image: string;
  icon: string;
  isActive: boolean;
}

const SEED_CATEGORIES: SeedCategory[] = [
  {
    name: "Electronics",
    slug: "electronics",
    description:
      "Phones, laptops, cameras, audio gear and other pre-loved gadgets.",
    image:
      "https://images.unsplash.com/photo-1498049794561-7780e7231661?auto=format&fit=crop&w=400&q=80",
    icon: "smartphone",
    isActive: true,
  },
  {
    name: "Fashion",
    slug: "fashion",
    description:
      "Clothing, shoes, bags and accessories for women, men and kids.",
    image:
      "https://images.unsplash.com/photo-1445205170230-053b83016050?auto=format&fit=crop&w=400&q=80",
    icon: "shirt",
    isActive: true,
  },
  {
    name: "Home Appliances",
    slug: "home-appliances",
    description:
      "Kitchen and household appliances that are still ready for daily use.",
    image:
      "https://images.unsplash.com/photo-1556911220-bff31c812dba?auto=format&fit=crop&w=400&q=80",
    icon: "refrigerator",
    isActive: true,
  },
  {
    name: "Books",
    slug: "books",
    description:
      "Fiction, academic books, textbooks, comics and magazines.",
    image:
      "https://images.unsplash.com/photo-1495446815901-a7297e633e8d?auto=format&fit=crop&w=400&q=80",
    icon: "book-open",
    isActive: true,
  },
  {
    name: "Sports",
    slug: "sports",
    description:
      "Fitness equipment, outdoor gear, bicycles and sports accessories.",
    image:
      "https://images.unsplash.com/photo-1517649763962-0c623066013b?auto=format&fit=crop&w=400&q=80",
    icon: "dumbbell",
    isActive: true,
  },
  {
    name: "Vehicles",
    slug: "vehicles",
    description:
      "Cars, motorcycles, scooters, spare parts and vehicle accessories.",
    image:
      "https://images.unsplash.com/photo-1492144534655-ae79c964c9d7?auto=format&fit=crop&w=400&q=80",
    icon: "car-front",
    isActive: true,
  },
  {
    name: "Furniture",
    slug: "furniture",
    description:
      "Sofas, beds, tables, chairs and home or office furnishings.",
    image:
      "https://images.unsplash.com/photo-1555041469-a586c61ea9bc?auto=format&fit=crop&w=400&q=80",
    icon: "armchair",
    isActive: true,
  },
];

async function seedCategories() {
  await connectDatabase();
  await ensureCategoryIndexes();

  const collection = categoriesCollection();
  let inserted = 0;
  let skipped = 0;

  for (const seed of SEED_CATEGORIES) {
    const existing = await collection.findOne({
      $or: [
        { slug: seed.slug },
        { name: { $regex: `^${seed.name}$`, $options: "i" } },
      ],
    });

    if (existing) {
      skipped += 1;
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
      isActive: seed.isActive,
      createdAt: now,
      updatedAt: now,
    };

    try {
      await collection.insertOne(category);
      inserted += 1;
      console.log(`Inserted category: ${seed.name}`);
    } catch (error) {
      if (
        error &&
        typeof error === "object" &&
        "code" in error &&
        (error as { code?: unknown }).code === 11000
      ) {
        skipped += 1;
        continue;
      }
      throw error;
    }
  }

  console.log(
    `Category seed complete: ${inserted} inserted, ${skipped} skipped.`,
  );
}

try {
  await seedCategories();
} finally {
  await mongoClient.close();
}
