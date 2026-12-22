import React, { useEffect, useMemo, useState } from 'react';
import { motion } from 'motion/react';
import {
  ArrowRight,
  ArrowUpRight,
  BarChart3,
  Globe,
  KeyRound,
  MessageSquare,
  MessagesSquare,
  Package,
  PlusSquare,
  Search,
  ShoppingBag,
  Star,
  Store,
  User,
} from 'lucide-react';
import { AccountVerificationGate } from './components/AccountVerificationGate';
import { AccountView } from './components/AccountView';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer';
import { CreatorStudioView } from './components/CreatorStudioView';
import { ErrorBoundary } from './components/ErrorBoundary';
import { FeedbackView } from './components/FeedbackView';
import { FirebaseProvider, useMarketplaceAuth } from './components/FirebaseProvider';
import { MessagesView } from './components/MessagesView';
import { OfflineIndicator } from './components/OfflineIndicator';
import { OrdersView } from './components/OrdersView';
import { OverviewView } from './components/OverviewView';
import { ProductDetailModal } from './components/ProductDetailModal';
import { ProductVisual } from './components/ProductVisual';
import { PWAInstallButton } from './components/PWAInstallButton';
import { VendorHubView } from './components/VendorHubView';
import { HERO_IMAGE_URL } from './data/catalogSeed';
import {
  CURRENCIES,
  CURRENCY_LIST,
  formatMoneyFromUsdCents,
  GLOBAL_DESTINATIONS,
} from './lib/currency';
import { computeRecommendations } from './lib/recommendations';
import type {
  CartItem,
  ChatLaunchTarget,
  CurrencyCode,
  Product,
  ProductCategory,
  ProductVariation,
} from './types/marketplace';

type ActiveView =
  | 'shop'
  | 'overview'
  | 'orders'
  | 'vendor'
  | 'messages'
  | 'feedback'
  | 'creator'
  | 'account';

const CATEGORY_TABS: ('All' | ProductCategory)[] = [
  'All',
  'Lighting',
  'Audio',
  'Horology',
  'Ceramics',
  'Travel Carry',
  'Home Objects',
];

const QUICK_CURRENCIES: CurrencyCode[] = ['USD', 'EUR', 'GBP', 'JPY', 'PKR', 'AED'];

const IN_USE_SCENES: {
  title: string;
  location: string;
  caption: string;
  category: ProductCategory;
  imageUrl: string;
  spanClass: string;
}[] = [
  {
    title: 'Architectural Desk Lighting in Daily Studio Use',
    location: 'Copenhagen & London Workspaces',
    caption:
      'Machined brass task lamps paired with tactile oak desks—priced in your local currency with automatic regional voltage specs.',
    category: 'Lighting',
    imageUrl: '/src/assets/images/product_brass_lamp_1797071159107.jpg',
    spanClass: 'lg:col-span-6',
  },
  {
    title: 'Reference Studio Acoustics',
    location: 'Tokyo Listening Rooms',
    caption: 'Closed-back planar craftsmanship delivered pre-cleared via express air courier.',
    category: 'Audio',
    imageUrl: '/src/assets/images/product_studio_headphones_1797071157025.jpg',
    spanClass: 'lg:col-span-3',
  },
  {
    title: 'Full-Grain Cabin Carry',
    location: 'Milan to New York Routes',
    caption: 'Vegetable-tanned travel weekender built for carry-on overhead compartments.',
    category: 'Travel Carry',
    imageUrl: '/src/assets/images/product_italian_weekender_1797071159287.jpg',
    spanClass: 'lg:col-span-3',
  },
];

const PLACEHOLDER_TESTIMONIALS = [
  {
    name: 'Tariq Mahmood',
    role: 'Industrial Product Buyer',
    city: 'Lahore, Pakistan',
    quote:
      'Placeholder testimonial: Previously I avoided overseas boutiques because hidden FX fees broke our studio budget. Seeing totals in PKR upfront and tracking customs milestones through delivery made cross-border ordering effortless.',
  },
  {
    name: 'Claire Vance',
    role: 'Principal Interior Architect',
    city: 'London, United Kingdom',
    quote:
      'Placeholder testimonial: Sourcing lighting and ceramics across three continents used to mean juggling wire transfers. Checking out in GBP with a saved international card cut procurement time in half.',
  },
  {
    name: 'Kenji Sato',
    role: 'Independent Atelier Founder',
    city: 'Kyoto, Japan',
    quote:
      'Placeholder testimonial: Listing limited ceramic batches in USD while letting buyers settle in their own local currency doubled our inquiries from Europe and North America within two months.',
  },
];

const REVEAL_TRANSITION = {
  duration: 0.45,
  ease: [0.16, 1, 0.3, 1] as const,
};

function MarketplaceShell() {
  const {
    authReady,
    profileLoading,
    firebaseUser,
    userProfile,
    isAccountVerified,
    isAdmin,
    products,
    productsLoading,
    signInWithGoogle,
    updatePreferredCurrency,
  } = useMarketplaceAuth();

  const [activeView, setActiveView] = useState<ActiveView>('shop');
  const [currency, setCurrency] = useState<CurrencyCode>(() => {
    const saved = localStorage.getItem('meridian_currency') as CurrencyCode | null;
    return saved || 'USD';
  });
  const [destinationCountry, setDestinationCountry] = useState<string>(() => {
    return localStorage.getItem('meridian_country') || 'United States';
  });

  const [selectedCategory, setSelectedCategory] = useState<'All' | ProductCategory>('All');
  const [searchQuery, setSearchQuery] = useState('');
  const [viewedProductIds, setViewedProductIds] = useState<string[]>(() => {
    try {
      const raw = localStorage.getItem('meridian_viewed');
      return raw ? (JSON.parse(raw) as string[]) : [];
    } catch {
      return [];
    }
  });
  const [cartItems, setCartItems] = useState<CartItem[]>(() => {
    try {
      const raw = localStorage.getItem('meridian_cart');
      return raw ? (JSON.parse(raw) as CartItem[]) : [];
    } catch {
      return [];
    }
  });

  const [activeProduct, setActiveProduct] = useState<Product | null>(null);
  const [bagOpen, setBagOpen] = useState(false);
  const [bagInitialStep, setBagInitialStep] = useState<'bag' | 'checkout'>('bag');
  const [trackingLookupCode, setTrackingLookupCode] = useState('');
  const [ordersTab, setOrdersTab] = useState<'placed' | 'saved'>('placed');
  const [chatLaunchTarget, setChatLaunchTarget] = useState<ChatLaunchTarget | null>(null);

  useEffect(() => {
    if (userProfile?.preferredCurrency) {
      setCurrency(userProfile.preferredCurrency);
    }
    if (userProfile?.defaultCountry) {
      setDestinationCountry(userProfile.defaultCountry);
    }
  }, [userProfile]);

  useEffect(() => {
    localStorage.setItem('meridian_currency', currency);
  }, [currency]);

  useEffect(() => {
    localStorage.setItem('meridian_country', destinationCountry);
  }, [destinationCountry]);

  useEffect(() => {
    localStorage.setItem('meridian_cart', JSON.stringify(cartItems));
  }, [cartItems]);

  useEffect(() => {
    localStorage.setItem('meridian_viewed', JSON.stringify(viewedProductIds.slice(0, 15)));
  }, [viewedProductIds]);

  const handleCurrencyChange = (nextCurrency: CurrencyCode) => {
    setCurrency(nextCurrency);
    if (firebaseUser) {
      void updatePreferredCurrency(nextCurrency);
    }
  };

  const openProductDetail = (product: Product) => {
    setActiveProduct(product);
    setViewedProductIds((prev) => [product.id, ...prev.filter((id) => id !== product.id)].slice(0, 15));
  };

  const getCartKey = (productId: string, variationId?: string) =>
    variationId ? `${productId}::${variationId}` : productId;

  const addToCart = (product: Product, qty = 1, variation?: ProductVariation) => {
    const targetKey = getCartKey(product.id, variation?.id);
    const maxStock = variation ? variation.stock : product.stock;
    setCartItems((prev) => {
      const existing = prev.find(
        (item) => getCartKey(item.product.id, item.variation?.id) === targetKey
      );
      if (existing) {
        return prev.map((item) =>
          getCartKey(item.product.id, item.variation?.id) === targetKey
            ? { ...item, quantity: Math.min(Math.max(1, maxStock), item.quantity + qty) }
            : item
        );
      }
      return [...prev, { product, variation, quantity: qty }];
    });
    setViewedProductIds((prev) => [product.id, ...prev.filter((id) => id !== product.id)].slice(0, 15));
  };

  const updateCartQty = (cartKey: string, qty: number) => {
    if (qty <= 0) {
      setCartItems((prev) =>
        prev.filter((item) => getCartKey(item.product.id, item.variation?.id) !== cartKey)
      );
      return;
    }
    setCartItems((prev) =>
      prev.map((item) =>
        getCartKey(item.product.id, item.variation?.id) === cartKey
          ? { ...item, quantity: qty }
          : item
      )
    );
  };

  const removeFromCart = (cartKey: string) => {
    setCartItems((prev) =>
      prev.filter((item) => getCartKey(item.product.id, item.variation?.id) !== cartKey)
    );
  };

  const scrollToCatalog = (category?: 'All' | ProductCategory) => {
    if (category) {
      setSelectedCategory(category);
    }
    setActiveView('shop');
    requestAnimationFrame(() => {
      document.getElementById('catalog-grid')?.scrollIntoView({ behavior: 'smooth' });
    });
  };

  const filteredProducts = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCat = selectedCategory === 'All' || p.category === selectedCategory;
      const matchesSearch =
        !q ||
        p.title.toLowerCase().includes(q) ||
        p.vendorName.toLowerCase().includes(q) ||
        p.originCountry.toLowerCase().includes(q) ||
        p.originCity.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.tags.some((t) => t.toLowerCase().includes(q));
      return matchesCat && matchesSearch;
    });
  }, [products, selectedCategory, searchQuery]);

  const recommendations = useMemo(
    () =>
      computeRecommendations({
        allProducts: products,
        viewedProductIds,
        cartItems,
        currency,
        limit: 4,
      }),
    [products, viewedProductIds, cartItems, currency]
  );

  const totalBagCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);

  if (!authReady || (firebaseUser && profileLoading)) {
    return (
      <div className="min-h-screen bg-[#0B1020] text-[#F5F3EE] flex items-center justify-center px-6">
        <div className="text-center space-y-3">
          <p className="font-display text-2xl font-semibold text-[#F5F3EE]">Meridian</p>
          <p className="text-xs text-[#B8B5AE]">Checking account verification...</p>
        </div>
      </div>
    );
  }

  if (!isAccountVerified) {
    return <AccountVerificationGate />;
  }

  return (
    <div className="min-h-screen flex flex-col bg-[#0B1020] text-[#F5F3EE]">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-40 bg-[#0B1020]/90 backdrop-blur-md border-b border-white/10">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-14 md:h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => setActiveView('shop')}
            className="font-display text-xl md:text-2xl font-semibold tracking-tight text-[#F5F3EE] whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6EE7B7] rounded-lg px-1"
          >
            Meridian
          </button>

          {/* Zone 2: Single-line Nav Links (Desktop) */}
          <nav className="hidden md:flex items-center gap-4 lg:gap-6 text-xs lg:text-sm font-medium text-[#B8B5AE]">
            {(
              isAdmin
                ? ([
                    ['shop', 'Shop'],
                    ['overview', 'Overview'],
                    ['orders', 'Orders'],
                    ['vendor', 'Listings'],
                    ['messages', 'Message'],
                    ['creator', 'Creator Studio'],
                    ['account', 'Account'],
                  ] as [ActiveView, string][])
                : ([
                    ['shop', 'Shop'],
                    ['feedback', 'Feedback'],
                    ['creator', 'Creator Studio'],
                    ['account', 'Account'],
                    ['messages', 'Message'],
                    ['orders', 'Track Order'],
                  ] as [ActiveView, string][])
            ).map(([viewKey, label]) => (
              <button
                key={viewKey}
                type="button"
                onClick={() => setActiveView(viewKey)}
                className={`whitespace-nowrap shrink-0 py-1 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6EE7B7] rounded ${
                  activeView === viewKey
                    ? 'text-[#F5F3EE] border-b-2 border-[#6EE7B7]'
                    : 'hover:text-[#F5F3EE]'
                }`}
              >
                {label}
              </button>
            ))}
          </nav>

          {/* Zone 3: 1 Primary Action */}
          <button
            type="button"
            onClick={() => {
              setBagInitialStep('bag');
              setBagOpen(true);
            }}
            className="inline-flex items-center gap-2 px-4 py-2 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.97] transition-all duration-150 whitespace-nowrap shrink-0 shadow-[0_8px_24px_-6px_rgba(110,231,183,0.45)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5F3EE]"
          >
            <ShoppingBag className="w-3.5 h-3.5" />
            <span className="tabular-nums">Bag ({totalBagCount})</span>
          </button>
        </div>
      </header>

      <main className="flex-1">
        {activeView === 'shop' && (
          <>
            {/* 1. Hero Section: Short bold headline, one supporting line, one main button, striking product visual */}
            <section className="relative overflow-hidden coral-glow">
              <div className="max-w-7xl mx-auto px-5 sm:px-6 pt-10 pb-14 md:pt-16 md:pb-20">
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 lg:gap-12 items-stretch">
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={REVEAL_TRANSITION}
                    className="lg:col-span-5 flex flex-col justify-between py-2"
                  >
                    <div>
                      <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC] font-medium">
                        Worldwide Curated Marketplace · 10 Currencies
                      </p>
                      <h1 className="mt-4 text-[clamp(2.35rem,4.3vw,3.85rem)] font-semibold text-[#F5F3EE] leading-[1.06] tracking-[-0.02em] [text-wrap:balance]">
                        Shop independent studios, settled in your currency.
                      </h1>
                      <p className="mt-5 text-base md:text-lg text-[#B8B5AE] leading-relaxed max-w-xl">
                        Buy direct from verified global makers with instant multi-currency checkout, any international card, and live customs tracking.
                      </p>
                    </div>

                    <div className="mt-8 flex flex-wrap items-center gap-5">
                      <button
                        type="button"
                        onClick={() => scrollToCatalog()}
                        className="inline-flex items-center justify-center gap-2.5 px-7 py-4 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.97] transition-all duration-150 shadow-[0_16px_40px_-10px_rgba(110,231,183,0.55)] cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F5F3EE]"
                      >
                        <span>Shop the Collection</span>
                        <ArrowRight className="w-4 h-4" />
                      </button>

                      <button
                        type="button"
                        onClick={() => setActiveView('orders')}
                        className="inline-flex items-center gap-1.5 py-2.5 px-2 min-h-[44px] text-sm font-medium text-[#F5F3EE] hover:text-[#86EFAC] transition-colors cursor-pointer"
                      >
                        <span>Track an order</span>
                        <ArrowUpRight className="w-4 h-4" />
                      </button>
                    </div>
                  </motion.div>

                  <motion.div
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={{ ...REVEAL_TRANSITION, delay: 0.08 }}
                    className="lg:col-span-7 relative rounded-3xl overflow-hidden border border-white/10 bg-[#121933] min-h-[300px] sm:min-h-[400px] lg:min-h-[490px] shadow-[0_32px_80px_-20px_rgba(0,0,0,0.75)]"
                  >
                    <img
                      src={HERO_IMAGE_URL}
                      alt="Curated brass desk lamp, ceramic carafe, and leather travel folio on travertine"
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B1020]/85 via-[#0B1020]/20 to-transparent" />
                    <div className="absolute bottom-0 inset-x-0 p-6 sm:p-8 flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                      <div>
                        <p className="text-xs uppercase tracking-[0.14em] text-[#86EFAC]">
                          Direct Studio Dispatch
                        </p>
                        <p className="mt-1 text-base sm:text-lg font-medium text-[#F5F3EE]">
                          Lighting, ceramics, horology, and travel carry shipped globally.
                        </p>
                      </div>
                      <span className="text-xs font-mono-data text-[#B8B5AE] shrink-0">
                        Active Currency · {currency}
                      </span>
                    </div>
                  </motion.div>
                </div>
              </div>
            </section>

            {/* 2. Three Key Benefits in an Asymmetric Card Grid */}
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.15 }}
              transition={REVEAL_TRANSITION}
              className="max-w-7xl mx-auto px-5 sm:px-6 py-14 md:py-20"
            >
              <div className="max-w-2xl mb-10">
                <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
                  Built for Borderless Shopping
                </p>
                <h2 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE] [text-wrap:balance]">
                  Three guarantees behind every international order.
                </h2>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {/* Benefit 1: Tall asymmetric marquee card */}
                <div className="lg:col-span-6 lg:row-span-2 bg-[#121933] border border-white/10 rounded-3xl p-7 md:p-9 flex flex-col justify-between shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] hover:border-[#6EE7B7]/35 transition-colors duration-200">
                  <div>
                    <p className="text-xs font-mono-data text-[#86EFAC]">01 · Multi-Currency</p>
                    <h3 className="mt-3 text-2xl md:text-3xl font-display font-semibold text-[#F5F3EE] leading-snug">
                      Shop in 10 local currencies without guesswork.
                    </h3>
                    <p className="mt-3 text-sm md:text-base text-[#B8B5AE] leading-relaxed">
                      Switch seamlessly between USD, EUR, GBP, JPY, PKR, AED, CAD, AUD, SGD, and CHF. Every product price, shipping rate, and checkout total updates immediately in your selected currency.
                    </p>
                  </div>

                  <div className="mt-8 pt-6 border-t border-white/10 space-y-3">
                    <p className="text-xs text-[#B8B5AE]">Try switching your live store currency:</p>
                    <div className="flex flex-wrap gap-2">
                      {QUICK_CURRENCIES.map((code) => (
                        <button
                          key={code}
                          type="button"
                          onClick={() => handleCurrencyChange(code)}
                          className={`px-3.5 py-2 min-h-[40px] rounded-xl text-xs font-mono-data font-medium transition-all duration-150 active:scale-[0.97] cursor-pointer ${
                            currency === code
                              ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                              : 'bg-[#0B1020] text-[#F5F3EE] border border-white/10 hover:border-[#6EE7B7]/50'
                          }`}
                        >
                          {code} · {CURRENCIES[code].symbol.trim()}
                        </button>
                      ))}
                    </div>
                  </div>
                </div>

                {/* Benefit 2: Top right card */}
                <div className="lg:col-span-6 bg-[#121933] border border-white/10 rounded-3xl p-7 md:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] hover:border-[#6EE7B7]/35 transition-colors duration-200">
                  <p className="text-xs font-mono-data text-[#86EFAC]">02 · Flexible Gateways</p>
                  <h3 className="mt-2.5 text-xl md:text-2xl font-display font-semibold text-[#F5F3EE]">
                    Any international card, saved securely to your Gmail wallet.
                  </h3>
                  <p className="mt-2.5 text-sm text-[#B8B5AE] leading-relaxed">
                    Checkout with Visa, Mastercard, Amex, UnionPay, any 4–19 digit card format, Google Pay, or Apple Pay. Only masked last-4 tokens are stored—never raw card numbers.
                  </p>
                </div>

                {/* Benefit 3: Bottom right card */}
                <div className="lg:col-span-6 bg-[#17203F] border border-white/10 rounded-3xl p-7 md:p-8 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)] hover:border-[#6EE7B7]/35 transition-colors duration-200">
                  <p className="text-xs font-mono-data text-[#86EFAC]">03 · Customs & Courier Tracking</p>
                  <h3 className="mt-2.5 text-xl md:text-2xl font-display font-semibold text-[#F5F3EE]">
                    Real-time parcel milestones from studio bench to your door.
                  </h3>
                  <p className="mt-2.5 text-sm text-[#B8B5AE] leading-relaxed">
                    Follow every shipment through seven international logistics stages—export customs, air transit, import clearance, and local courier delivery.
                  </p>
                </div>
              </div>
            </motion.section>

            {/* 3. Showcase of the Product in Use (Editorial Lookbook) */}
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={REVEAL_TRANSITION}
              className="max-w-7xl mx-auto px-5 sm:px-6 py-12 md:py-16 border-t border-white/10"
            >
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4 mb-10">
                <div>
                  <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
                    Showcase in Use · Editorial Lookbook
                  </p>
                  <h2 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE] [text-wrap:balance]">
                    Designed for working studios and everyday travel.
                  </h2>
                </div>
                <p className="text-xs text-[#B8B5AE] max-w-sm">
                  Explore how categories live inside real spaces, then browse active vendor stock below.
                </p>
              </div>

              <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
                {IN_USE_SCENES.map((scene) => (
                  <button
                    key={scene.title}
                    type="button"
                    onClick={() => scrollToCatalog(scene.category)}
                    className={`${scene.spanClass} group relative rounded-2xl overflow-hidden bg-[#121933] border border-white/10 text-left min-h-[280px] sm:min-h-[340px] shadow-[0_20px_50px_-15px_rgba(0,0,0,0.6)] hover:border-[#6EE7B7]/40 transition-all duration-200 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#6EE7B7]`}
                  >
                    <img
                      src={scene.imageUrl}
                      alt={scene.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover transition-transform duration-500 group-hover:scale-[1.03]"
                    />
                    <div className="absolute inset-0 bg-gradient-to-t from-[#0B1020]/95 via-[#0B1020]/35 to-transparent" />
                    <div className="absolute bottom-0 inset-x-0 p-6">
                      <p className="text-[11px] uppercase tracking-[0.12em] text-[#86EFAC]">
                        {scene.category} · {scene.location}
                      </p>
                      <h3 className="mt-1.5 text-lg font-semibold text-[#F5F3EE] group-hover:text-[#86EFAC] transition-colors">
                        {scene.title}
                      </h3>
                      <p className="mt-1.5 text-xs text-[#B8B5AE] leading-relaxed line-clamp-2">
                        {scene.caption}
                      </p>
                    </div>
                  </button>
                ))}
              </div>
            </motion.section>

            {/* 4. Live Global Catalog & Workspace Controls */}
            <section
              id="catalog-grid"
              className="max-w-7xl mx-auto px-5 sm:px-6 py-14 md:py-20 border-t border-white/10 space-y-8"
            >
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
                    Live Marketplace Inventory
                  </p>
                  <h2 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE]">
                    {selectedCategory === 'All' ? 'Global Collection' : selectedCategory}
                  </h2>
                </div>
                <span className="text-xs font-mono-data text-[#B8B5AE] tabular-nums">
                  {productsLoading
                    ? 'Syncing live listings...'
                    : `${filteredProducts.length} objects available`}
                </span>
              </div>

              {/* Controls Toolbar */}
              <div className="bg-[#121933] border border-white/10 rounded-2xl p-4 sm:p-5 space-y-4">
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
                  <div className="relative flex-1 max-w-md">
                    <Search className="w-4 h-4 text-[#B8B5AE] absolute left-3.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search objects, studios, or origin countries..."
                      className="w-full pl-10 pr-4 py-2.5 min-h-[44px] text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/10 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                    />
                  </div>

                  <div className="flex flex-wrap items-center gap-3">
                    <label className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] bg-[#0B1020] border border-white/10 rounded-xl text-xs">
                      <span className="text-[#B8B5AE]">Currency</span>
                      <select
                        aria-label="Select display currency"
                        value={currency}
                        onChange={(e) => handleCurrencyChange(e.target.value as CurrencyCode)}
                        className="font-mono-data font-medium text-[#F5F3EE] bg-[#0B1020] focus:outline-none cursor-pointer"
                      >
                        {CURRENCY_LIST.map((c) => (
                          <option key={c.code} value={c.code} className="bg-[#121933] text-[#F5F3EE]">
                            {c.code} ({c.symbol.trim()})
                          </option>
                        ))}
                      </select>
                      {currency !== 'USD' && (
                        <span className="hidden sm:inline text-[11px] font-mono-data text-[#B8B5AE] pl-2 border-l border-white/10">
                          1 USD = {CURRENCIES[currency].rateFromUsd} {currency}
                        </span>
                      )}
                    </label>

                    <label className="inline-flex items-center gap-2 px-3.5 py-2 min-h-[44px] bg-[#0B1020] border border-white/10 rounded-xl text-xs">
                      <Globe className="w-3.5 h-3.5 text-[#86EFAC]" />
                      <span className="text-[#B8B5AE]">Ship to</span>
                      <select
                        aria-label="Select shipping destination country"
                        value={destinationCountry}
                        onChange={(e) => setDestinationCountry(e.target.value)}
                        className="font-medium text-[#F5F3EE] bg-[#0B1020] focus:outline-none cursor-pointer"
                      >
                        {GLOBAL_DESTINATIONS.map((d) => (
                          <option key={d.name} value={d.name} className="bg-[#121933] text-[#F5F3EE]">
                            {d.name}
                          </option>
                        ))}
                      </select>
                    </label>

                    {firebaseUser ? (
                      <button
                        type="button"
                        onClick={() => setActiveView('account')}
                        className="px-4 py-2.5 min-h-[44px] bg-[#17203F] border border-white/10 rounded-xl text-xs font-medium text-[#F5F3EE] hover:border-[#6EE7B7]/50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        {firebaseUser.displayName || firebaseUser.email}
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void signInWithGoogle()}
                        className="px-4 py-2.5 min-h-[44px] bg-[#0B1020] border border-white/15 rounded-xl text-xs font-medium text-[#F5F3EE] hover:border-[#6EE7B7] hover:text-[#86EFAC] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Sign in with Gmail
                      </button>
                    )}
                  </div>
                </div>

                {/* Category Segmented Controls */}
                <div className="flex items-center gap-2 overflow-x-auto pb-1">
                  {CATEGORY_TABS.map((cat) => (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setSelectedCategory(cat)}
                      className={`px-4 py-2 min-h-[40px] rounded-xl text-xs font-medium transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer ${
                        selectedCategory === cat
                          ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                          : 'bg-[#0B1020] text-[#B8B5AE] border border-white/10 hover:text-[#F5F3EE]'
                      }`}
                    >
                      {cat}
                    </button>
                  ))}
                </div>
              </div>

              {/* Products Grid or Clean Empty State */}
              {filteredProducts.length === 0 ? (
                <div className="p-10 md:p-14 bg-[#121933] border border-white/10 rounded-3xl text-center space-y-4">
                  {products.length === 0 ? (
                    <>
                      <p className="text-xl font-display font-semibold text-[#F5F3EE]">
                        No live products are listed yet.
                      </p>
                      <p className="text-sm text-[#B8B5AE] max-w-md mx-auto leading-relaxed">
                        {isAdmin
                          ? 'Open Active Listings to publish your first product for global shoppers in 10 currencies.'
                          : 'New curated objects from our store will appear here as soon as they are published.'}
                      </p>
                      {isAdmin && (
                        <button
                          type="button"
                          onClick={() => setActiveView('vendor')}
                          className="inline-flex items-center gap-2 px-6 py-3.5 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.97] transition-all cursor-pointer"
                        >
                          <span>List Your First Product</span>
                          <ArrowRight className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </>
                  ) : (
                    <>
                      <p className="text-base font-medium text-[#F5F3EE]">
                        No objects match your current filter.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory('All');
                          setSearchQuery('');
                        }}
                        className="px-5 py-2.5 min-h-[40px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    </>
                  )}
                </div>
              ) : (
                <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-7">
                  {filteredProducts.map((product) => (
                    <article
                      key={product.id}
                      className="group bg-[#121933] border border-white/10 rounded-2xl overflow-hidden flex flex-col justify-between shadow-[0_18px_40px_-15px_rgba(0,0,0,0.45)] transition-all duration-200 hover:-translate-y-1 hover:border-[#6EE7B7]/40"
                    >
                      <div>
                        <button
                          type="button"
                          onClick={() => openProductDetail(product)}
                          className="block w-full aspect-[4/3] bg-[#0E152B] overflow-hidden cursor-pointer"
                        >
                          <ProductVisual
                            imageUrl={product.imageUrl}
                            visualVariant={product.visualVariant}
                            title={product.title}
                            category={product.category}
                            className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                          />
                        </button>

                        <div className="p-5 sm:p-6">
                          <div className="flex items-center justify-between gap-2 text-[11px] tracking-[0.1em] uppercase text-[#B8B5AE]">
                            <span>
                              {product.category} · {product.originCountry}
                            </span>
                            {product.stock <= 5 && product.stock > 0 && (
                              <span className="text-[#86EFAC] font-medium">Limited Run</span>
                            )}
                          </div>

                          <button
                            type="button"
                            onClick={() => openProductDetail(product)}
                            className="mt-2 text-left block w-full cursor-pointer"
                          >
                            <h3 className="text-lg font-semibold text-[#F5F3EE] group-hover:text-[#86EFAC] transition-colors">
                              {product.title}
                            </h3>
                          </button>

                          <p className="mt-1 text-xs text-[#B8B5AE]">
                            {product.vendorName} · {product.originCity}
                            {(product.variationCount ?? 0) > 0 && (
                              <>
                                {' · '}
                                <span className="text-[#86EFAC]">
                                  {product.variationCount}{' '}
                                  {product.variationCount === 1 ? 'option' : 'options'}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      <div className="px-5 sm:px-6 pb-5 sm:pb-6 pt-3.5 border-t border-white/10 space-y-3">
                        <div className="flex items-center justify-between gap-3">
                          <p className="text-[15px] font-mono-data font-semibold text-[#F5F3EE]">
                            {(product.variationCount ?? 0) > 0 ? 'From ' : ''}
                            {formatMoneyFromUsdCents(product.priceUsdCents, currency)}
                          </p>
                          <p className="flex items-center gap-1 text-xs text-[#B8B5AE] tabular-nums">
                            <Star className="w-3 h-3 fill-[#6EE7B7] text-[#6EE7B7]" />
                            <span>{product.ratingAvg.toFixed(1)}</span>
                            <span>({product.reviewCount})</span>
                          </p>
                        </div>

                        {product.stock === 0 ? (
                          <button
                            type="button"
                            disabled
                            className="w-full px-4 py-2.5 min-h-[42px] bg-[#0B1020] border border-white/10 text-[#B8B5AE] text-xs font-semibold rounded-xl opacity-50"
                          >
                            Sold Out
                          </button>
                        ) : (
                          <div className="grid grid-cols-2 gap-2">
                            <button
                              type="button"
                              onClick={() => {
                                if ((product.variationCount ?? 0) > 0) {
                                  openProductDetail(product);
                                } else {
                                  addToCart(product, 1);
                                  setBagInitialStep('bag');
                                  setBagOpen(true);
                                }
                              }}
                              className="px-3 py-2.5 min-h-[42px] bg-[#0B1020] border border-white/15 hover:border-[#6EE7B7] text-[#F5F3EE] text-xs font-medium rounded-xl transition-colors whitespace-nowrap cursor-pointer"
                            >
                              {(product.variationCount ?? 0) > 0 ? 'Options' : 'Add to Bag'}
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if ((product.variationCount ?? 0) > 0) {
                                  openProductDetail(product);
                                } else {
                                  addToCart(product, 1);
                                  setBagInitialStep('checkout');
                                  setBagOpen(true);
                                }
                              }}
                              className="px-3 py-2.5 min-h-[42px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.97] transition-all duration-150 whitespace-nowrap cursor-pointer"
                            >
                              Buy Now
                            </button>
                          </div>
                        )}
                      </div>
                    </article>
                  ))}
                </div>
              )}

              {/* Contextual Recommendations */}
              {recommendations.length > 0 && (
                <div className="pt-10 border-t border-white/10">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 mb-7">
                    <div>
                      <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
                        Contextual Recommendation Engine
                      </p>
                      <h3 className="mt-1.5 text-2xl font-display font-semibold text-[#F5F3EE]">
                        Recommended for Your Collection
                      </h3>
                    </div>
                    <p className="text-xs text-[#B8B5AE]">
                      Tailored from your browsing history, bag pairings, and {currency} availability.
                    </p>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
                    {recommendations.map(({ product, reason }) => (
                      <div
                        key={product.id}
                        className="bg-[#121933] border border-white/10 rounded-2xl p-4 flex flex-col justify-between hover:border-[#6EE7B7]/40 transition-colors"
                      >
                        <div>
                          <button
                            type="button"
                            onClick={() => openProductDetail(product)}
                            className="block w-full aspect-[4/3] bg-[#0E152B] rounded-xl overflow-hidden cursor-pointer"
                          >
                            <ProductVisual
                              imageUrl={product.imageUrl}
                              visualVariant={product.visualVariant}
                              title={product.title}
                              category={product.category}
                            />
                          </button>
                          <p className="mt-3 text-xs text-[#86EFAC] font-medium">{reason}</p>
                          <button
                            type="button"
                            onClick={() => openProductDetail(product)}
                            className="mt-1 text-left text-sm font-semibold text-[#F5F3EE] hover:underline cursor-pointer"
                          >
                            {product.title}
                          </button>
                        </div>

                        <div className="mt-4 pt-3 border-t border-white/10 flex items-center justify-between gap-2">
                          <span className="text-sm font-mono-data font-medium text-[#F5F3EE]">
                            {formatMoneyFromUsdCents(product.priceUsdCents, currency)}
                          </span>
                          <div className="flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => addToCart(product, 1)}
                              className="px-2.5 py-1.5 min-h-[34px] rounded-lg bg-[#0B1020] border border-white/10 text-xs font-medium text-[#F5F3EE] hover:border-[#6EE7B7] cursor-pointer"
                            >
                              + Add
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                if ((product.variationCount ?? 0) > 0) {
                                  openProductDetail(product);
                                } else {
                                  addToCart(product, 1);
                                  setBagInitialStep('checkout');
                                  setBagOpen(true);
                                }
                              }}
                              className="px-3 py-1.5 min-h-[34px] rounded-lg bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold hover:bg-[#93F5CB] cursor-pointer"
                            >
                              Buy
                            </button>
                          </div>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
            </section>

            {/* 5. Social Proof — Clearly Marked Placeholders */}
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.12 }}
              transition={REVEAL_TRANSITION}
              className="max-w-7xl mx-auto px-5 sm:px-6 py-14 md:py-20 border-t border-white/10 space-y-8"
            >
              <div className="flex flex-col md:flex-row md:items-end justify-between gap-4">
                <div>
                  <p className="text-xs tracking-[0.14em] uppercase text-[#86EFAC]">
                    Social Proof · Clearly Marked Placeholders
                  </p>
                  <h2 className="mt-2 text-3xl md:text-4xl font-semibold text-[#F5F3EE] [text-wrap:balance]">
                    Trusted by collectors and independent studios.
                  </h2>
                </div>
                <p className="text-xs text-[#B8B5AE]">
                  Sample placeholder testimonials below—replace with verified buyer stories as orders complete.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
                {PLACEHOLDER_TESTIMONIALS.map((item) => (
                  <blockquote
                    key={item.name}
                    className="bg-[#121933] border border-white/10 rounded-2xl p-6 sm:p-7 flex flex-col justify-between shadow-[0_20px_50px_-15px_rgba(0,0,0,0.45)]"
                  >
                    <div>
                      <p className="text-[11px] font-mono-data uppercase tracking-[0.12em] text-[#86EFAC]">
                        Placeholder Review · Replaceable Sample
                      </p>
                      <p className="mt-4 text-sm text-[#F5F3EE]/90 leading-relaxed">
                        “{item.quote}”
                      </p>
                    </div>
                    <footer className="mt-6 pt-4 border-t border-white/10">
                      <p className="text-sm font-semibold text-[#F5F3EE]">{item.name}</p>
                      <p className="text-xs text-[#B8B5AE]">
                        {item.role} · {item.city}
                      </p>
                    </footer>
                  </blockquote>
                ))}
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 border border-white/10 bg-[#121933] rounded-2xl divide-y sm:divide-y-0 sm:divide-x divide-white/10">
                <div className="p-6">
                  <p className="text-xs text-[#B8B5AE]">Settlement Currencies (Live Feature)</p>
                  <p className="mt-1.5 text-2xl font-mono-data font-semibold text-[#F5F3EE]">
                    10 Global Currencies
                  </p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#B8B5AE]">Sample Placeholder Rating</p>
                  <p className="mt-1.5 text-2xl font-mono-data font-semibold text-[#86EFAC]">
                    4.9 / 5.0 (Sample)
                  </p>
                </div>
                <div className="p-6">
                  <p className="text-xs text-[#B8B5AE]">Logistics Checkpoints (Live Feature)</p>
                  <p className="mt-1.5 text-2xl font-mono-data font-semibold text-[#F5F3EE]">
                    7 Customs Milestones
                  </p>
                </div>
              </div>
            </motion.section>

            {/* 6. Closing Call to Action */}
            <motion.section
              initial={{ opacity: 0, y: 14 }}
              whileInView={{ opacity: 1, y: 0 }}
              viewport={{ once: true, amount: 0.2 }}
              transition={REVEAL_TRANSITION}
              className="max-w-7xl mx-auto px-5 sm:px-6 pb-16 md:pb-24"
            >
              <div className="relative overflow-hidden rounded-3xl bg-[#121933] border border-white/10 coral-glow-center p-8 sm:p-12 md:p-16 text-center shadow-[0_32px_80px_-20px_rgba(0,0,0,0.75)]">
                <p className="text-xs tracking-[0.16em] uppercase text-[#86EFAC]">
                  Ready Worldwide
                </p>
                <h2 className="mt-3 text-3xl sm:text-4xl md:text-5xl font-semibold text-[#F5F3EE] max-w-2xl mx-auto [text-wrap:balance]">
                  Start collecting from global ateliers today.
                </h2>
                <p className="mt-4 text-sm sm:text-base text-[#B8B5AE] max-w-xl mx-auto leading-relaxed">
                  {isAdmin
                    ? `Browse live inventory in ${currency}, pay with any saved international card, or open Active Listings to publish new products.`
                    : `Browse live inventory in ${currency}, pay securely with any saved international card, and manage your saved delivery preferences.`}
                </p>

                <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
                  <button
                    type="button"
                    onClick={() => scrollToCatalog()}
                    className="inline-flex items-center justify-center gap-2 px-8 py-4 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.97] transition-all duration-150 shadow-[0_16px_40px_-10px_rgba(110,231,183,0.55)] cursor-pointer"
                  >
                    <span>Browse Global Catalog</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                  {isAdmin ? (
                    <button
                      type="button"
                      onClick={() => setActiveView('vendor')}
                      className="inline-flex items-center justify-center px-6 py-4 min-h-[48px] border border-white/15 bg-[#0B1020]/60 text-[#F5F3EE] text-sm font-medium rounded-xl hover:border-[#6EE7B7]/60 transition-colors cursor-pointer"
                    >
                      Manage Active Listings
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setActiveView('account')}
                      className="inline-flex items-center justify-center px-6 py-4 min-h-[48px] border border-white/15 bg-[#0B1020]/60 text-[#F5F3EE] text-sm font-medium rounded-xl hover:border-[#6EE7B7]/60 transition-colors cursor-pointer"
                    >
                      Account & Payment Cards
                    </button>
                  )}
                </div>
              </div>
            </motion.section>
          </>
        )}

        {activeView === 'overview' && (
          <OverviewView
            currency={currency}
            onOpenShop={() => setActiveView('shop')}
            onOpenOrders={() => setActiveView('orders')}
          />
        )}

        {activeView === 'orders' && (
          <OrdersView
            initialTrackingCode={trackingLookupCode}
            initialTab={ordersTab}
            currency={currency}
            onOpenVendorPayouts={isAdmin ? () => setActiveView('vendor') : undefined}
            onBackToShop={() => setActiveView('shop')}
          />
        )}

        {activeView === 'vendor' && (
          <VendorHubView currency={currency} onBackToShop={() => setActiveView('shop')} />
        )}

        {activeView === 'messages' && (
          <MessagesView
            launchTarget={chatLaunchTarget}
            onConsumeLaunchTarget={() => setChatLaunchTarget(null)}
            onBackToShop={() => setActiveView('shop')}
          />
        )}

        {activeView === 'feedback' && <FeedbackView onBackToShop={() => setActiveView('shop')} />}

        {activeView === 'creator' && (
          <CreatorStudioView onNavigate={(v) => setActiveView(v)} />
        )}

        {activeView === 'account' && (
          <AccountView
            currency={currency}
            onChangeCurrency={handleCurrencyChange}
            destinationCountry={destinationCountry}
            onChangeDestination={setDestinationCountry}
            onOpenCreatorStudio={() => setActiveView('creator')}
          />
        )}
      </main>

      {/* Simple Footer */}
      <footer className="border-t border-white/10 bg-[#080C18] pb-20 md:pb-0">
        <div className="max-w-7xl mx-auto px-5 sm:px-6 py-12 grid grid-cols-1 md:grid-cols-3 gap-8 text-sm">
          <div>
            <p className="font-display text-xl font-semibold text-[#F5F3EE]">Meridian</p>
            <p className="mt-2 text-xs text-[#B8B5AE] leading-relaxed max-w-xs">
              Worldwide curated marketplace connecting independent studios with global buyers across 10 currencies and customs-cleared delivery tracking.
            </p>
            <div className="mt-4">
              <PWAInstallButton label="Install Android & Desktop App" />
            </div>
          </div>

          <div className="flex flex-col gap-2.5 text-xs text-[#B8B5AE]">
            <p className="font-semibold text-[#F5F3EE] mb-1">Marketplace</p>
            <button type="button" onClick={() => setActiveView('shop')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
              Global Catalog
            </button>
            <button type="button" onClick={() => setActiveView('orders')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
              Track Order
            </button>
            {isAdmin && (
              <>
                <button type="button" onClick={() => setActiveView('overview')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
                  Sales Overview
                </button>
                <button type="button" onClick={() => setActiveView('vendor')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
                  Active Listings
                </button>
              </>
            )}
          </div>

          <div className="flex flex-col gap-2.5 text-xs text-[#B8B5AE]">
            <p className="font-semibold text-[#F5F3EE] mb-1">Account & Support</p>
            <button type="button" onClick={() => setActiveView('messages')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
              Encrypted Messages
            </button>
            <button type="button" onClick={() => setActiveView('account')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
              Gmail Profile & Payment Cards
            </button>
            <button type="button" onClick={() => setActiveView('creator')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
              Creator Studio
            </button>
            <button type="button" onClick={() => setActiveView('feedback')} className="text-left min-h-[32px] hover:text-[#86EFAC] cursor-pointer">
              Send Website Feedback
            </button>
            <p className="pt-2 text-[11px] text-[#8E8B84]">
              © {new Date().getFullYear()} Meridian Global Exchange.
            </p>
          </div>
        </div>
      </footer>

      {/* Android & Mobile Fixed Bottom Thumb Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#0B1020]/95 backdrop-blur-md border-t border-white/10 pb-[env(safe-area-inset-bottom)]"
      >
        <div className={`grid items-center h-14 px-1 ${isAdmin ? 'grid-cols-7' : 'grid-cols-6'}`}>
          {(
            isAdmin
              ? ([
                  { key: 'shop', label: 'Shop', Icon: Store },
                  { key: 'overview', label: 'Overview', Icon: BarChart3 },
                  { key: 'orders', label: 'Orders', Icon: Package },
                  { key: 'vendor', label: 'Listings', Icon: PlusSquare },
                  { key: 'messages', label: 'Message', Icon: MessagesSquare },
                  { key: 'creator', label: 'Studio', Icon: KeyRound },
                  { key: 'account', label: 'Account', Icon: User },
                ] as const)
              : ([
                  { key: 'shop', label: 'Shop', Icon: Store },
                  { key: 'feedback', label: 'Feedback', Icon: MessageSquare },
                  { key: 'creator', label: 'Studio', Icon: KeyRound },
                  { key: 'account', label: 'Account', Icon: User },
                  { key: 'messages', label: 'Message', Icon: MessagesSquare },
                  { key: 'orders', label: 'Track Order', Icon: Package },
                ] as const)
          ).map(({ key, label, Icon }) => {
            const active = activeView === key;
            return (
              <button
                key={key}
                type="button"
                onClick={() => {
                  setActiveView(key);
                  window.scrollTo({ top: 0, behavior: 'smooth' });
                }}
                className={`min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded-lg transition-colors cursor-pointer ${
                  active ? 'text-[#86EFAC]' : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
                }`}
              >
                <Icon className="w-5 h-5" strokeWidth={active ? 2.25 : 1.75} />
                <span className="text-[9.5px] sm:text-[10px] font-medium tracking-tight whitespace-nowrap">
                  {label}
                </span>
              </button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />

      {activeProduct && (
        <ProductDetailModal
          product={activeProduct}
          currency={currency}
          destinationCountry={destinationCountry}
          allProducts={products}
          viewedProductIds={viewedProductIds}
          cartItems={cartItems}
          onClose={() => setActiveProduct(null)}
          onSelectProduct={(p) => openProductDetail(p)}
          onAddToCart={(p, qty, variation) => addToCart(p, qty, variation)}
          onBuyNow={(p, qty, variation) => {
            addToCart(p, qty, variation);
            setActiveProduct(null);
            setBagInitialStep('checkout');
            setBagOpen(true);
          }}
          onMessageSeller={(p) => {
            setActiveProduct(null);
            setChatLaunchTarget({
              sellerId: p.vendorId,
              sellerName: p.vendorName,
              productId: p.id,
              productTitle: p.title,
            });
            setActiveView('messages');
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      )}

      <CartCheckoutDrawer
        isOpen={bagOpen}
        initialStep={bagInitialStep}
        cartItems={cartItems}
        currency={currency}
        destinationCountry={destinationCountry}
        onChangeDestination={setDestinationCountry}
        onClose={() => setBagOpen(false)}
        onUpdateQty={updateCartQty}
        onRemoveItem={removeFromCart}
        onClearCart={() => setCartItems([])}
        onOrderConfirmed={(trackingCode) => {
          setOrdersTab('placed');
          setTrackingLookupCode(trackingCode);
          setActiveView('orders');
        }}
        onOpenSavedOrders={
          isAdmin
            ? () => {
                setOrdersTab('saved');
                setActiveView('orders');
              }
            : undefined
        }
      />
    </div>
  );
}

export default function App() {
  return (
    <ErrorBoundary>
      <FirebaseProvider>
        <MarketplaceShell />
      </FirebaseProvider>
    </ErrorBoundary>
  );
}
