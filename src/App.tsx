import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import {
  BarChart3,
  Globe,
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
import { AccountView } from './components/AccountView';
import { CartCheckoutDrawer } from './components/CartCheckoutDrawer';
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
import { SignInModal } from './components/SignInModal';
import { VendorHubView } from './components/VendorHubView';
import {
  CURRENCIES,
  CURRENCY_LIST,
  formatMoneyFromUsdCents,
  GLOBAL_DESTINATIONS,
} from './lib/currency';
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

const REVEAL_TRANSITION = {
  duration: 0.42,
  ease: [0.16, 1, 0.3, 1] as const,
};

const VIEW_TRANSITION = {
  duration: 0.22,
  ease: [0.16, 1, 0.3, 1] as const,
};

const TAB_SPRING = {
  type: 'spring' as const,
  stiffness: 420,
  damping: 34,
};

function MarketplaceShell() {
  const {
    firebaseUser,
    userProfile,
    isAccountVerified,
    isAdmin,
    products,
    productsLoading,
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
  const [buyNowItem, setBuyNowItem] = useState<CartItem | null>(null);
  const [bagOpen, setBagOpen] = useState(false);
  const [bagInitialStep, setBagInitialStep] = useState<'bag' | 'checkout'>('bag');
  const [trackingLookupCode, setTrackingLookupCode] = useState('');
  const [ordersTab, setOrdersTab] = useState<'placed' | 'saved'>('placed');
  const [chatLaunchTarget, setChatLaunchTarget] = useState<ChatLaunchTarget | null>(null);

  // Sign-in / verification prompt (only triggered when buying or opening account-protected views)
  const [signInOpen, setSignInOpen] = useState(false);
  const [signInReason, setSignInReason] = useState<string | null>(null);
  const [pendingAfterAuth, setPendingAfterAuth] = useState<
    null | { type: 'checkout' } | { type: 'buy_now' } | { type: 'view'; view: ActiveView }
  >(null);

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
    setViewedProductIds((prev) =>
      [product.id, ...prev.filter((id) => id !== product.id)].slice(0, 15)
    );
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
    setViewedProductIds((prev) =>
      [product.id, ...prev.filter((id) => id !== product.id)].slice(0, 15)
    );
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

  const requireSignIn = useCallback(
    (
      reason: string,
      after?: { type: 'checkout' } | { type: 'buy_now' } | { type: 'view'; view: ActiveView }
    ) => {
      setSignInReason(reason);
      setPendingAfterAuth(after || null);
      setSignInOpen(true);
    },
    []
  );

  const handleAuthReady = useCallback(() => {
    const next = pendingAfterAuth;
    setSignInOpen(false);
    setSignInReason(null);
    setPendingAfterAuth(null);
    if (next?.type === 'checkout' || next?.type === 'buy_now') {
      if (next.type === 'checkout') {
        setBuyNowItem(null);
      }
      setBagInitialStep('checkout');
      setBagOpen(true);
    } else if (next?.type === 'view') {
      setActiveView(next.view);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, [pendingAfterAuth]);

  const navigateTo = useCallback(
    (view: ActiveView) => {
      if (view === 'shop' || view === 'account') {
        setActiveView(view);
        window.scrollTo({ top: 0, behavior: 'smooth' });
        return;
      }
      if (!firebaseUser || !isAccountVerified) {
        requireSignIn(
          view === 'messages'
            ? 'Sign in to chat with the store.'
            : view === 'orders'
              ? 'Sign in to track and manage your orders.'
              : 'Sign in to continue.',
          { type: 'view', view }
        );
        return;
      }
      setActiveView(view);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    },
    [firebaseUser, isAccountVerified, requireSignIn]
  );

  const handleBuyNow = useCallback(
    (product: Product, qty = 1, variation?: ProductVariation) => {
      setBuyNowItem({ product, variation, quantity: qty });
      setActiveProduct(null);
      if (!firebaseUser || !isAccountVerified) {
        requireSignIn('Sign in to complete your purchase.', { type: 'buy_now' });
        return;
      }
      setBagInitialStep('checkout');
      setBagOpen(true);
    },
    [firebaseUser, isAccountVerified, requireSignIn]
  );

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

  const totalBagCount = cartItems.reduce((sum, item) => sum + item.quantity, 0);

  const desktopNavItems: [ActiveView, string][] = isAdmin
    ? [
        ['shop', 'Items'],
        ['overview', 'Overview'],
        ['orders', 'Orders'],
        ['vendor', 'Listings'],
        ['messages', 'Messages'],
      ]
    : [
        ['shop', 'Items'],
        ['orders', 'Track Order'],
        ['messages', 'Messages'],
        ['feedback', 'Feedback'],
      ];

  const mobileNavItems = isAdmin
    ? ([
        { key: 'shop', label: 'Items', Icon: Store },
        { key: 'overview', label: 'Overview', Icon: BarChart3 },
        { key: 'orders', label: 'Orders', Icon: Package },
        { key: 'vendor', label: 'Listings', Icon: PlusSquare },
        { key: 'messages', label: 'Chat', Icon: MessagesSquare },
        { key: 'account', label: 'Account', Icon: User },
      ] as const)
    : ([
        { key: 'shop', label: 'Items', Icon: Store },
        { key: 'orders', label: 'Orders', Icon: Package },
        { key: 'messages', label: 'Chat', Icon: MessagesSquare },
        { key: 'feedback', label: 'Feedback', Icon: MessageSquare },
        { key: 'account', label: 'Account', Icon: User },
      ] as const);

  return (
    <div className="min-h-screen flex flex-col bg-[#F5EFE6] text-[#231108]">
      {/* Top Bar — Deep Espresso Brown matching reference video */}
      <header className="sticky top-0 z-40 bg-[#4A2310] border-b border-[#341608]">
        <div className="max-w-7xl mx-auto px-5 sm:px-8 h-16 flex items-center justify-between gap-6">
          {/* Zone 1: Brand Wordmark */}
          <button
            type="button"
            onClick={() => navigateTo('shop')}
            className="text-lg sm:text-xl font-extrabold tracking-tight text-white whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C79B] rounded px-1"
          >
            Zelora
          </button>

          {/* Zone 2: Clean single-line links (Desktop) */}
          <nav className="hidden md:flex items-center gap-6 text-xs lg:text-sm font-medium text-[#F0DFC8]/85">
            {desktopNavItems.map(([viewKey, label]) => (
              <button
                key={viewKey}
                type="button"
                onClick={() => navigateTo(viewKey)}
                className={`relative whitespace-nowrap shrink-0 py-1.5 transition-colors cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C79B] rounded ${
                  activeView === viewKey ? 'text-white' : 'hover:text-white'
                }`}
              >
                {label}
                {activeView === viewKey && (
                  <motion.span
                    layoutId="desktop-nav-underline"
                    transition={TAB_SPRING}
                    className="absolute inset-x-0 bottom-0 h-[2px] bg-[#E8C79B]"
                  />
                )}
              </button>
            ))}
          </nav>

          {/* Zone 3: Bag (if items or signed in) + Outlined Login / Sign up button */}
          <div className="flex items-center gap-2.5 sm:gap-3 shrink-0">
            {totalBagCount > 0 && (
              <motion.button
                type="button"
                whileTap={{ scale: 0.96 }}
                onClick={() => {
                  setBuyNowItem(null);
                  setBagInitialStep('bag');
                  setBagOpen(true);
                }}
                className="inline-flex items-center gap-1.5 px-3 py-2 min-h-[40px] bg-[#B85312] hover:bg-[#A0460E] text-white text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white"
              >
                <ShoppingBag className="w-3.5 h-3.5" />
                <motion.span
                  key={totalBagCount}
                  initial={{ scale: 1.25, opacity: 0.75 }}
                  animate={{ scale: 1, opacity: 1 }}
                  transition={{ type: 'spring', stiffness: 520, damping: 24 }}
                  className="tabular-nums"
                >
                  Bag ({totalBagCount})
                </motion.span>
              </motion.button>
            )}

            {firebaseUser ? (
              <button
                type="button"
                onClick={() => navigateTo('account')}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 min-h-[40px] border border-white/55 hover:border-white bg-transparent text-white text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C79B]"
              >
                <User className="w-3.5 h-3.5" />
                <span className="max-w-[110px] truncate">
                  {firebaseUser.displayName?.split(' ')[0] || 'Account'}
                </span>
              </button>
            ) : (
              <button
                type="button"
                onClick={() => requireSignIn('Sign in or create an account to buy products.')}
                className="inline-flex items-center justify-center px-4 py-2 min-h-[40px] border border-white/60 hover:border-white hover:bg-white/10 bg-transparent text-white text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C79B]"
              >
                Login / Sign up
              </button>
            )}
          </div>
        </div>
      </header>

      <main className="flex-1">
        <AnimatePresence mode="wait">
          {activeView === 'shop' && (
            <motion.div
              key="view-shop"
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
              transition={VIEW_TRANSITION}
            >
              {/* 1. Hero Section — Burnished leather brown with dashed cream stitching frame */}
              <section className="leather-hero px-4 sm:px-6 lg:px-10 py-6 sm:py-8 md:py-10">
                <div className="max-w-[1380px] mx-auto stitch-frame px-6 sm:px-12 md:px-16 lg:px-20 py-14 sm:py-20 md:py-28 lg:py-32">
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    transition={REVEAL_TRANSITION}
                    className="max-w-xl"
                  >
                    <h1 className="text-[clamp(2.55rem,5.2vw,4.35rem)] font-extrabold text-white leading-[1.06] tracking-[-0.025em] [text-wrap:balance]">
                      Quality goods made to last
                    </h1>
                    <p className="mt-5 text-base sm:text-lg text-[#F0E1CE] leading-relaxed max-w-lg">
                      Curated products and everyday essentials from Zelora. Browse freely and sign in only when you are ready to buy.
                    </p>

                    <div className="mt-8 flex flex-wrap items-center gap-3">
                      <motion.button
                        type="button"
                        whileTap={{ scale: 0.97 }}
                        onClick={() => scrollToCatalog()}
                        className="px-5 py-3 min-h-[44px] bg-[#B85312] hover:bg-[#A0460E] text-white text-sm font-semibold rounded-[4px] transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C79B]"
                      >
                        See the Items
                      </motion.button>

                      <motion.a
                        href="https://wa.me/923190147735"
                        target="_blank"
                        rel="noopener noreferrer"
                        whileTap={{ scale: 0.97 }}
                        className="inline-flex items-center justify-center px-5 py-3 min-h-[44px] bg-[#1F7A3E] hover:bg-[#196432] text-white text-sm font-semibold rounded-[4px] transition-colors whitespace-nowrap cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E8C79B]"
                      >
                        Chat on WhatsApp
                      </motion.a>
                    </div>
                  </motion.div>
                </div>
              </section>

              {/* 2. Catalog Section — Warm Parchment Cream Band ("Items for sale") */}
              <section
                id="catalog-grid"
                className="bg-[#F5EFE6] text-[#231108] px-5 sm:px-8 lg:px-10 py-14 sm:py-16 md:py-20"
              >
                <div className="max-w-7xl mx-auto space-y-8">
                  <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3">
                    <div>
                      <h2 className="text-2xl sm:text-3xl font-extrabold text-[#231108] tracking-[-0.02em]">
                        {selectedCategory === 'All' ? 'Items for sale' : selectedCategory}
                      </h2>
                      <p className="mt-1.5 text-sm text-[#624B3B]">
                        {productsLoading
                          ? 'Loading available items...'
                          : products.length === 0
                            ? 'New items are coming soon. Message us on WhatsApp.'
                            : `Showing ${filteredProducts.length} ${
                                filteredProducts.length === 1 ? 'item' : 'items'
                              } — sign in only when you buy.`}
                      </p>
                    </div>

                    {products.length > 0 && (
                      <div className="flex flex-wrap items-center gap-2.5">
                        <label className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] bg-[#FFFDF9] border border-[#D4C5B2] rounded-[4px] text-xs">
                          <span className="text-[#624B3B]">Currency</span>
                          <select
                            aria-label="Select display currency"
                            value={currency}
                            onChange={(e) => handleCurrencyChange(e.target.value as CurrencyCode)}
                            className="font-mono-data font-semibold text-[#231108] bg-transparent focus:outline-none cursor-pointer"
                          >
                            {CURRENCY_LIST.map((c) => (
                              <option key={c.code} value={c.code} className="bg-[#FFFDF9] text-[#231108]">
                                {c.code} ({c.symbol.trim()})
                              </option>
                            ))}
                          </select>
                        </label>

                        <label className="inline-flex items-center gap-2 px-3 py-2 min-h-[40px] bg-[#FFFDF9] border border-[#D4C5B2] rounded-[4px] text-xs">
                          <Globe className="w-3.5 h-3.5 text-[#B85312]" />
                          <select
                            aria-label="Select shipping destination country"
                            value={destinationCountry}
                            onChange={(e) => setDestinationCountry(e.target.value)}
                            className="font-medium text-[#231108] bg-transparent focus:outline-none cursor-pointer"
                          >
                            {GLOBAL_DESTINATIONS.map((d) => (
                              <option key={d.name} value={d.name} className="bg-[#FFFDF9] text-[#231108]">
                                {d.name}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                    )}
                  </div>

                  {/* Show compact search & category bar when products exist */}
                  {products.length > 0 && (
                    <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4 pb-6 border-b border-[#DFD3C3]">
                      <div className="relative flex-1 max-w-md">
                        <Search className="w-4 h-4 text-[#624B3B] absolute left-3 top-1/2 -translate-y-1/2" />
                        <input
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search items or categories..."
                          className="w-full pl-9 pr-3 py-2.5 min-h-[42px] text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-[4px] focus:outline-none focus:border-[#B85312]"
                        />
                      </div>

                      <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
                        {CATEGORY_TABS.map((cat) => {
                          const isSelected = selectedCategory === cat;
                          return (
                            <motion.button
                              key={cat}
                              type="button"
                              whileTap={{ scale: 0.96 }}
                              onClick={() => setSelectedCategory(cat)}
                              className={`relative px-3.5 py-2 min-h-[38px] rounded-[4px] text-xs font-semibold transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                                isSelected
                                  ? 'text-white'
                                  : 'text-[#624B3B] border border-[#D4C5B2] bg-[#FFFDF9] hover:text-[#231108] hover:border-[#4A2310]'
                              }`}
                            >
                              {isSelected && (
                                <motion.span
                                  layoutId="category-pill-active"
                                  transition={TAB_SPRING}
                                  className="absolute inset-0 rounded-[4px] bg-[#4A2310]"
                                />
                              )}
                              <span className="relative z-10">{cat}</span>
                            </motion.button>
                          );
                        })}
                      </div>
                    </div>
                  )}

                  {/* Catalog Content or Clean Empty State matching video */}
                  {products.length === 0 ? (
                    isAdmin ? (
                      <div className="pt-2">
                        <button
                          type="button"
                          onClick={() => navigateTo('vendor')}
                          className="px-5 py-2.5 min-h-[42px] bg-[#B85312] hover:bg-[#A0460E] text-white text-xs font-semibold rounded-[4px] transition-colors cursor-pointer"
                        >
                          Add First Item in Listings
                        </button>
                      </div>
                    ) : null
                  ) : filteredProducts.length === 0 ? (
                    <div className="py-10 space-y-3">
                      <p className="text-sm font-medium text-[#231108]">
                        No items match your current filter.
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          setSelectedCategory('All');
                          setSearchQuery('');
                        }}
                        className="px-4 py-2 min-h-[38px] bg-[#4A2310] text-white text-xs font-semibold rounded-[4px] cursor-pointer"
                      >
                        Reset Filters
                      </button>
                    </div>
                  ) : (
                    <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-6">
                      <AnimatePresence mode="popLayout">
                        {filteredProducts.map((product, index) => (
                          <motion.article
                            layout
                            key={product.id}
                            initial={{ opacity: 0, y: 14 }}
                            animate={{ opacity: 1, y: 0 }}
                            exit={{ opacity: 0, scale: 0.96 }}
                            transition={{
                              duration: 0.26,
                              delay: Math.min(index, 5) * 0.03,
                              ease: [0.16, 1, 0.3, 1],
                              layout: { type: 'spring', stiffness: 320, damping: 32 },
                            }}
                            whileHover={{ y: -3 }}
                            className="group bg-[#FFFDF9] border border-[#DFD3C3] rounded-lg overflow-hidden flex flex-col justify-between transition-shadow duration-200 hover:shadow-[0_12px_28px_-10px_rgba(46,22,9,0.2)]"
                          >
                            <div>
                              <button
                                type="button"
                                onClick={() => openProductDetail(product)}
                                className="block w-full aspect-[4/3] bg-[#EDE3D4] overflow-hidden cursor-pointer"
                              >
                                <ProductVisual
                                  imageUrl={product.imageUrl}
                                  visualVariant={product.visualVariant}
                                  title={product.title}
                                  category={product.category}
                                  className="w-full h-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
                                />
                              </button>

                              <div className="p-5">
                                <p className="text-[11px] uppercase tracking-[0.08em] text-[#624B3B]">
                                  {product.category} · {product.originCountry}
                                  {product.stock <= 5 && product.stock > 0 ? ' · Limited Run' : ''}
                                </p>

                                <button
                                  type="button"
                                  onClick={() => openProductDetail(product)}
                                  className="mt-1.5 text-left block w-full cursor-pointer"
                                >
                                  <h3 className="text-base font-bold text-[#231108] group-hover:text-[#B85312] transition-colors">
                                    {product.title}
                                  </h3>
                                </button>

                                <p className="mt-1 text-xs text-[#624B3B]">
                                  {product.vendorName} · {product.originCity}
                                  {(product.variationCount ?? 0) > 0 && (
                                    <span>
                                      {' · '}
                                      {product.variationCount}{' '}
                                      {product.variationCount === 1 ? 'option' : 'options'}
                                    </span>
                                  )}
                                </p>
                              </div>
                            </div>

                            <div className="px-5 pb-5 pt-3 border-t border-[#EAE0D3] space-y-3">
                              <div className="flex items-center justify-between gap-3">
                                <p className="text-[15px] font-mono-data font-semibold text-[#231108]">
                                  {(product.variationCount ?? 0) > 0 ? 'From ' : ''}
                                  {formatMoneyFromUsdCents(product.priceUsdCents, currency)}
                                </p>
                                <p className="flex items-center gap-1 text-xs text-[#624B3B] tabular-nums">
                                  <Star className="w-3.5 h-3.5 fill-[#B85312] text-[#B85312]" />
                                  <span>{product.ratingAvg.toFixed(1)}</span>
                                  <span>({product.reviewCount})</span>
                                </p>
                              </div>

                              {product.stock === 0 ? (
                                <button
                                  type="button"
                                  disabled
                                  className="w-full px-4 py-2.5 min-h-[42px] bg-[#EDE3D4] text-[#624B3B] text-xs font-semibold rounded-[4px] opacity-75"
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
                                        setBuyNowItem(null);
                                        addToCart(product, 1);
                                        setBagInitialStep('bag');
                                        setBagOpen(true);
                                      }
                                    }}
                                    className="px-3 py-2.5 min-h-[42px] bg-[#FFFDF9] border border-[#4A2310]/40 hover:border-[#4A2310] text-[#231108] text-xs font-semibold rounded-[4px] transition-colors whitespace-nowrap cursor-pointer"
                                  >
                                    {(product.variationCount ?? 0) > 0 ? 'Options' : 'Add to Bag'}
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      if ((product.variationCount ?? 0) > 0) {
                                        openProductDetail(product);
                                      } else {
                                        handleBuyNow(product, 1);
                                      }
                                    }}
                                    className="px-3 py-2.5 min-h-[42px] bg-[#B85312] hover:bg-[#A0460E] text-white text-xs font-semibold rounded-[4px] active:scale-[0.97] transition-all whitespace-nowrap cursor-pointer"
                                  >
                                    Buy Now
                                  </button>
                                </div>
                              )}
                            </div>
                          </motion.article>
                        ))}
                      </AnimatePresence>
                    </div>
                  )}

                  {currency !== 'USD' && products.length > 0 && (
                    <p className="text-xs font-mono-data text-[#624B3B]">
                      Exchange rate: 1 USD = {CURRENCIES[currency].rateFromUsd} {currency}
                    </p>
                  )}
                </div>
              </section>
            </motion.div>
          )}

          {activeView === 'overview' && (
            <motion.div
              key="view-overview"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={VIEW_TRANSITION}
            >
              <OverviewView
                currency={currency}
                onOpenShop={() => navigateTo('shop')}
                onOpenOrders={() => navigateTo('orders')}
              />
            </motion.div>
          )}

          {activeView === 'orders' && (
            <motion.div
              key="view-orders"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={VIEW_TRANSITION}
            >
              <OrdersView
                initialTrackingCode={trackingLookupCode}
                initialTab={ordersTab}
                currency={currency}
                onOpenVendorPayouts={isAdmin ? () => navigateTo('vendor') : undefined}
                onBackToShop={() => navigateTo('shop')}
              />
            </motion.div>
          )}

          {activeView === 'vendor' && (
            <motion.div
              key="view-vendor"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={VIEW_TRANSITION}
            >
              <VendorHubView currency={currency} onBackToShop={() => navigateTo('shop')} />
            </motion.div>
          )}

          {activeView === 'messages' && (
            <motion.div
              key="view-messages"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={VIEW_TRANSITION}
            >
              <MessagesView
                launchTarget={chatLaunchTarget}
                onConsumeLaunchTarget={() => setChatLaunchTarget(null)}
                onBackToShop={() => navigateTo('shop')}
              />
            </motion.div>
          )}

          {activeView === 'feedback' && (
            <motion.div
              key="view-feedback"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={VIEW_TRANSITION}
            >
              <FeedbackView onBackToShop={() => navigateTo('shop')} />
            </motion.div>
          )}

          {activeView === 'account' && (
            <motion.div
              key="view-account"
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              exit={{ opacity: 0, y: -6 }}
              transition={VIEW_TRANSITION}
            >
              <AccountView
                currency={currency}
                onChangeCurrency={handleCurrencyChange}
                destinationCountry={destinationCountry}
                onChangeDestination={setDestinationCountry}
              />
            </motion.div>
          )}
        </AnimatePresence>
      </main>

      {/* Contact Footer — Deep Espresso Brown matching reference video */}
      <footer className="bg-[#2E1609] text-white px-5 sm:px-8 lg:px-10 pt-10 pb-24 md:pb-12">
        <div className="max-w-7xl mx-auto flex flex-col md:flex-row md:items-end justify-between gap-8">
          <div className="space-y-2 text-sm">
            <h2 className="text-base font-bold text-white">Contact Zelora</h2>
            <p className="text-[#F0DFC8]">
              WhatsApp:{' '}
              <a
                href="https://wa.me/923190147735"
                target="_blank"
                rel="noopener noreferrer"
                className="underline underline-offset-4 hover:text-white transition-colors tabular-nums"
              >
                03190147735
              </a>
            </p>
            <p className="text-[#F0DFC8]">
              Email{' '}
              <a
                href="mailto:ranawasif0039@gmail.com"
                className="underline underline-offset-4 hover:text-white transition-colors"
              >
                ranawasif0039@gmail.com
              </a>
            </p>
            <div className="pt-1 flex flex-wrap items-center gap-4 text-xs text-[#F0DFC8]">
              <PWAInstallButton variant="footer" label="Install App" />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-x-5 gap-y-2 text-xs text-[#F0DFC8]">
            <button
              type="button"
              onClick={() => navigateTo('shop')}
              className="hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
            >
              Items
            </button>
            <button
              type="button"
              onClick={() => navigateTo('orders')}
              className="hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
            >
              Track Order
            </button>
            <button
              type="button"
              onClick={() => navigateTo('account')}
              className="hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
            >
              Account
            </button>
            <button
              type="button"
              onClick={() => navigateTo('feedback')}
              className="hover:text-white underline underline-offset-4 transition-colors cursor-pointer"
            >
              Feedback
            </button>
          </div>
        </div>
      </footer>

      {/* Mobile Bottom Navigation */}
      <nav
        aria-label="Mobile Navigation"
        className="md:hidden fixed bottom-0 inset-x-0 z-40 bg-[#4A2310] border-t border-[#341608] pb-[env(safe-area-inset-bottom)]"
      >
        <div
          className={`grid items-center h-14 px-1 ${
            isAdmin ? 'grid-cols-6' : 'grid-cols-5'
          }`}
        >
          {mobileNavItems.map(({ key, label, Icon }) => {
            const active = activeView === key;
            return (
              <motion.button
                key={key}
                type="button"
                whileTap={{ scale: 0.9 }}
                onClick={() => navigateTo(key)}
                className={`relative min-h-[44px] flex flex-col items-center justify-center gap-0.5 rounded transition-colors cursor-pointer ${
                  active ? 'text-white' : 'text-[#E8C79B]/80 hover:text-white'
                }`}
              >
                {active && (
                  <motion.span
                    layoutId="mobile-nav-indicator"
                    transition={TAB_SPRING}
                    className="absolute top-0 inset-x-3 h-[2px] bg-[#E8C79B]"
                  />
                )}
                <Icon className="w-4 h-4" strokeWidth={active ? 2.25 : 1.75} />
                <span className="text-[10px] font-medium whitespace-nowrap">{label}</span>
              </motion.button>
            );
          })}
        </div>
      </nav>

      <OfflineIndicator />

      <AnimatePresence>
        {activeProduct && (
          <ProductDetailModal
            key={activeProduct.id}
            product={activeProduct}
            currency={currency}
            destinationCountry={destinationCountry}
            allProducts={products}
            viewedProductIds={viewedProductIds}
            cartItems={cartItems}
            onClose={() => setActiveProduct(null)}
            onSelectProduct={(p) => openProductDetail(p)}
            onAddToCart={(p, qty, variation) => addToCart(p, qty, variation)}
            onBuyNow={(p, qty, variation) => handleBuyNow(p, qty, variation)}
            onMessageSeller={(p) => {
              setActiveProduct(null);
              if (!firebaseUser || !isAccountVerified) {
                setChatLaunchTarget({
                  sellerId: p.vendorId,
                  sellerName: p.vendorName,
                  productId: p.id,
                  productTitle: p.title,
                });
                requireSignIn('Sign in to chat with the seller.', {
                  type: 'view',
                  view: 'messages',
                });
                return;
              }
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
      </AnimatePresence>

      <CartCheckoutDrawer
        isOpen={bagOpen}
        initialStep={bagInitialStep}
        cartItems={cartItems}
        directCheckoutItem={buyNowItem}
        currency={currency}
        destinationCountry={destinationCountry}
        onChangeDestination={setDestinationCountry}
        onClose={() => {
          setBagOpen(false);
          setBuyNowItem(null);
        }}
        onUpdateQty={updateCartQty}
        onRemoveItem={removeFromCart}
        onClearCart={() => setCartItems([])}
        onClearDirectItem={() => setBuyNowItem(null)}
        onRequireSignIn={(reason) => {
          setBagOpen(false);
          requireSignIn(reason, { type: buyNowItem ? 'buy_now' : 'checkout' });
        }}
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

      <SignInModal
        isOpen={signInOpen}
        reason={signInReason}
        onClose={() => {
          setSignInOpen(false);
          setSignInReason(null);
          setPendingAfterAuth(null);
          setBuyNowItem(null);
        }}
        onReady={handleAuthReady}
      />
    </div>
  );
}

export default function App() {
  return (
    <MotionConfig reducedMotion="user">
      <ErrorBoundary>
        <FirebaseProvider>
          <MarketplaceShell />
        </FirebaseProvider>
      </ErrorBoundary>
    </MotionConfig>
  );
}
