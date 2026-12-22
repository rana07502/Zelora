import type { CartItem, CurrencyCode, Product, ProductCategory } from '../types/marketplace';
import { CURRENCIES } from './currency';

export interface RecommendedItem {
  product: Product;
  reason: string;
}

const COMPLEMENTARY_CATEGORIES: Record<ProductCategory, ProductCategory[]> = {
  Lighting: ['Home Objects', 'Ceramics', 'Audio'],
  Audio: ['Lighting', 'Home Objects', 'Horology'],
  Horology: ['Travel Carry', 'Home Objects', 'Audio'],
  Ceramics: ['Home Objects', 'Lighting', 'Travel Carry'],
  'Travel Carry': ['Horology', 'Home Objects', 'Ceramics'],
  'Home Objects': ['Lighting', 'Ceramics', 'Audio'],
};

const CURRENCY_REGION_AFFINITY: Partial<Record<CurrencyCode, string[]>> = {
  EUR: ['Denmark', 'Germany', 'Italy', 'Switzerland'],
  GBP: ['United Kingdom', 'Denmark', 'Italy'],
  JPY: ['Japan', 'Switzerland', 'Germany'],
  PKR: ['Pakistan', 'United Kingdom', 'Italy'],
  CHF: ['Switzerland', 'Germany', 'Italy'],
  USD: ['United States', 'Japan', 'Italy', 'Denmark'],
};

export function computeRecommendations(params: {
  allProducts: Product[];
  viewedProductIds: string[];
  cartItems: CartItem[];
  currency: CurrencyCode;
  activeProductId?: string;
  limit?: number;
}): RecommendedItem[] {
  const { allProducts, viewedProductIds, cartItems, currency, activeProductId, limit = 4 } = params;

  const cartIds = new Set(cartItems.map((c) => c.product.id));
  const viewedProducts = viewedProductIds
    .map((id) => allProducts.find((p) => p.id === id))
    .filter((p): p is Product => Boolean(p));

  const viewedCategories = new Set(viewedProducts.map((p) => p.category));
  const cartCategories = new Set(cartItems.map((c) => c.product.category));
  const viewedTags = new Set(viewedProducts.flatMap((p) => p.tags));
  const preferredCountries = CURRENCY_REGION_AFFINITY[currency] || [];
  const regionLabel = CURRENCIES[currency]?.regionLabel || 'Global';

  const candidates = allProducts.filter(
    (p) => p.status === 'active' && p.stock > 0 && p.id !== activeProductId && !cartIds.has(p.id)
  );

  const scored = candidates.map((product) => {
    let score = product.ratingAvg * 10 + Math.min(product.reviewCount, 60) * 0.25;
    let reason = `Highly rated (${product.ratingAvg.toFixed(1)} average)`;

    // 1. Complementary pairing with items in shopping bag
    let pairedCategory: ProductCategory | null = null;
    for (const cCat of cartCategories) {
      if (COMPLEMENTARY_CATEGORIES[cCat]?.includes(product.category)) {
        pairedCategory = cCat;
        break;
      }
    }
    if (pairedCategory) {
      score += 36;
      reason = `Pairs with your ${pairedCategory} selection`;
    } else if (viewedCategories.has(product.category)) {
      score += 26;
      reason = `Matches your interest in ${product.category}`;
    } else {
      const sharedTag = product.tags.find((t) => viewedTags.has(t));
      if (sharedTag) {
        score += 20;
        reason = `Crafted in ${sharedTag} material family`;
      } else if (preferredCountries.includes(product.originCountry)) {
        score += 14;
        reason = `Popular dispatch for ${regionLabel} shoppers`;
      }
    }

    if (product.featured) {
      score += 4;
    }

    return { product, score, reason };
  });

  scored.sort((a, b) => b.score - a.score);
  return scored.slice(0, limit).map(({ product, reason }) => ({ product, reason }));
}
