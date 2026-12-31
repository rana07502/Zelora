import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  addDoc,
  collection,
  doc,
  getDocs,
  increment,
  limit,
  orderBy,
  query,
  serverTimestamp,
  updateDoc,
  where,
} from 'firebase/firestore';
import { Globe, Lock, Minus, Plus, Star, ThumbsUp, Truck, X } from 'lucide-react';
import { INITIAL_REVIEWS } from '../data/catalogSeed';
import { estimateGlobalShippingUsdCents, formatMoneyFromUsdCents } from '../lib/currency';
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import { computeRecommendations } from '../lib/recommendations';
import type {
  CartItem,
  CurrencyCode,
  OrderRecord,
  Product,
  ProductPhoto,
  ProductReview,
  ProductVariation,
} from '../types/marketplace';
import { useMarketplaceAuth } from './FirebaseProvider';
import { ProductVisual } from './ProductVisual';

interface ProductDetailModalProps {
  product: Product;
  currency: CurrencyCode;
  destinationCountry: string;
  allProducts: Product[];
  viewedProductIds: string[];
  cartItems: CartItem[];
  onClose: () => void;
  onSelectProduct: (product: Product) => void;
  onAddToCart: (product: Product, quantity: number, variation?: ProductVariation) => void;
  onBuyNow: (product: Product, quantity: number, variation?: ProductVariation) => void;
  onMessageSeller?: (product: Product) => void;
}

export function ProductDetailModal({
  product,
  currency,
  destinationCountry,
  allProducts,
  viewedProductIds,
  cartItems,
  onClose,
  onSelectProduct,
  onAddToCart,
  onBuyNow,
  onMessageSeller,
}: ProductDetailModalProps) {
  const { firebaseUser, signInWithGoogle } = useMarketplaceAuth();
  const [quantity, setQuantity] = useState(1);
  const [liveReviews, setLiveReviews] = useState<ProductReview[]>([]);
  const [reviewsLoading, setReviewsLoading] = useState(false);
  const [extraPhotoUrls, setExtraPhotoUrls] = useState<string[]>([]);
  const [variations, setVariations] = useState<ProductVariation[]>([]);
  const [selectedVariationId, setSelectedVariationId] = useState<string | null>(null);
  const [activePhotoIndex, setActivePhotoIndex] = useState(0);

  // Review composer
  const [rating, setRating] = useState(5);
  const [reviewTitle, setReviewTitle] = useState('');
  const [reviewComment, setReviewComment] = useState('');
  const [submittingReview, setSubmittingReview] = useState(false);
  const [reviewNotice, setReviewNotice] = useState<string | null>(null);
  const [qualifyingOrderId, setQualifyingOrderId] = useState<string | null>(null);
  const [checkingPurchase, setCheckingPurchase] = useState(false);

  useEffect(() => {
    setQuantity(1);
    setReviewNotice(null);
    setActivePhotoIndex(0);
    setExtraPhotoUrls([]);
    setVariations([]);
    setSelectedVariationId(null);
  }, [product.id, product.imageUrl]);

  useEffect(() => {
    if (!product.persistedInFirestore) return;
    let active = true;
    const loadPhotosAndVariations = async () => {
      try {
        const [photosSnap, varsSnap] = await Promise.all([
          getDocs(
            query(
              collection(db, `products/${product.id}/photos`),
              orderBy('order', 'asc'),
              limit(4)
            )
          ),
          getDocs(
            query(
              collection(db, `products/${product.id}/variations`),
              orderBy('order', 'asc'),
              limit(25)
            )
          ),
        ]);
        if (!active) return;

        if (!photosSnap.empty) {
          const fetchedUrls = photosSnap.docs
            .map((d) => (d.data() as Omit<ProductPhoto, 'id'>).url)
            .filter((u): u is string => typeof u === 'string' && u.length > 0);
          setExtraPhotoUrls(fetchedUrls);
        }

        if (!varsSnap.empty) {
          const loadedVars: ProductVariation[] = varsSnap.docs.map((d) => ({
            ...(d.data() as Omit<ProductVariation, 'id'>),
            id: d.id,
          }));
          setVariations(loadedVars);
          const firstInStock = loadedVars.find((v) => v.stock > 0) || loadedVars[0];
          setSelectedVariationId(firstInStock.id);
        }
      } catch (err) {
        console.warn('Product photos/variations fetch fallback:', err);
      }
    };
    void loadPhotosAndVariations();
    return () => {
      active = false;
    };
  }, [product.id, product.imageUrl, product.persistedInFirestore]);

  const selectedVariation = useMemo(
    () => variations.find((v) => v.id === selectedVariationId) || null,
    [variations, selectedVariationId]
  );

  const galleryUrls = useMemo(() => {
    const varPhotos = variations
      .map((v) => v.imageUrl)
      .filter((u): u is string => typeof u === 'string' && u.length > 0);
    return Array.from(
      new Set([
        ...(product.imageUrl ? [product.imageUrl] : []),
        ...extraPhotoUrls,
        ...varPhotos,
      ])
    );
  }, [product.imageUrl, extraPhotoUrls, variations]);

  const activePriceUsdCents = selectedVariation
    ? selectedVariation.priceUsdCents
    : product.priceUsdCents;
  const activeStock = selectedVariation ? selectedVariation.stock : product.stock;

  const handleSelectVariation = (variation: ProductVariation) => {
    setSelectedVariationId(variation.id);
    setQuantity((q) => Math.min(q, Math.max(1, variation.stock)));
    if (variation.imageUrl) {
      const idx = galleryUrls.indexOf(variation.imageUrl);
      if (idx >= 0) {
        setActivePhotoIndex(idx);
      }
    }
  };

  useEffect(() => {
    let active = true;
    const loadReviews = async () => {
      setReviewsLoading(true);
      try {
        const q = query(
          collection(db, `products/${product.id}/reviews`),
          orderBy('createdAt', 'desc'),
          limit(30)
        );
        const snap = await getDocs(q);
        if (!active) return;
        setLiveReviews(
          snap.docs.map((d) => ({
            ...(d.data() as Omit<ProductReview, 'id'>),
            id: d.id,
          }))
        );
      } catch (err) {
        console.warn('Reviews fetch fallback:', err);
      } finally {
        if (active) setReviewsLoading(false);
      }
    };
    void loadReviews();
    return () => {
      active = false;
    };
  }, [product.id]);

  useEffect(() => {
    if (!firebaseUser) {
      setQualifyingOrderId(null);
      setCheckingPurchase(false);
      return;
    }
    let active = true;
    setCheckingPurchase(true);
    const loadPurchaseStatus = async () => {
      try {
        const ordersSnap = await getDocs(
          query(
            collection(db, 'orders'),
            where('buyerId', '==', firebaseUser.uid),
            limit(25)
          )
        );
        if (!active) return;
        const orders = ordersSnap.docs
          .map((d) => ({ ...(d.data() as Omit<OrderRecord, 'id'>), id: d.id }))
          .filter((o) => o.status !== 'cancelled' && o.items.length > 0);
        const matchingItemOrder = orders.find((o) =>
          o.items.some((item) => item.productId === product.id)
        );
        setQualifyingOrderId(matchingItemOrder?.id || orders[0]?.id || null);
      } catch (err) {
        console.warn('Purchase eligibility check failed:', err);
        if (active) setQualifyingOrderId(null);
      } finally {
        if (active) setCheckingPurchase(false);
      }
    };
    void loadPurchaseStatus();
    return () => {
      active = false;
    };
  }, [firebaseUser, product.id]);

  const combinedReviews = useMemo(() => {
    const seed = INITIAL_REVIEWS[product.id] || [];
    return [...liveReviews, ...seed];
  }, [liveReviews, product.id]);

  const avgRating = useMemo(() => {
    if (combinedReviews.length === 0) return product.ratingAvg;
    const sum = combinedReviews.reduce((acc, r) => acc + r.rating, 0);
    return sum / combinedReviews.length;
  }, [combinedReviews, product.ratingAvg]);

  const shippingPreview = useMemo(
    () =>
      estimateGlobalShippingUsdCents(
        destinationCountry,
        product.shippingWeightKg * quantity,
        activePriceUsdCents * quantity
      ),
    [destinationCountry, product.shippingWeightKg, activePriceUsdCents, quantity]
  );

  const pairedRecommendations = useMemo(
    () =>
      computeRecommendations({
        allProducts,
        viewedProductIds,
        cartItems,
        currency,
        activeProductId: product.id,
        limit: 3,
      }),
    [allProducts, viewedProductIds, cartItems, currency, product.id]
  );

  const handleReviewSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    if (!qualifyingOrderId) {
      setReviewNotice('Only buyers who have purchased an item from our store can publish a review.');
      return;
    }
    if (!product.persistedInFirestore) {
      setReviewNotice(
        'This curated preview item has not been published to the live catalog database yet. Once published by a vendor or admin, live reviews will sync here.'
      );
      return;
    }
    if (reviewTitle.trim().length < 2 || reviewComment.trim().length < 5) {
      setReviewNotice('Please include a short headline and at least 5 characters in your review.');
      return;
    }

    setSubmittingReview(true);
    setReviewNotice(null);
    const reviewsPath = `products/${product.id}/reviews`;
    try {
      const payload = {
        productId: product.id,
        authorId: firebaseUser.uid,
        authorName: firebaseUser.displayName || firebaseUser.email?.split('@')[0] || 'Verified Buyer',
        rating,
        title: reviewTitle.trim().slice(0, 120),
        comment: reviewComment.trim().slice(0, 1000),
        verifiedPurchase: true,
        helpfulCount: 0,
        orderId: qualifyingOrderId,
        createdAt: serverTimestamp(),
      };
      const docRef = await addDoc(collection(db, reviewsPath), payload);
      setLiveReviews((prev) => [
        {
          ...payload,
          id: docRef.id,
          createdAtIso: new Date().toISOString().slice(0, 10),
        },
        ...prev,
      ]);
      setReviewTitle('');
      setReviewComment('');
      setRating(5);
      setReviewNotice('Thank you—your review has been published.');
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, reviewsPath);
    } finally {
      setSubmittingReview(false);
    }
  };

  const handleHelpful = async (review: ProductReview) => {
    if (!firebaseUser || !product.persistedInFirestore || review.id.startsWith('rev-seed-')) return;
    const path = `products/${product.id}/reviews/${review.id}`;
    try {
      await updateDoc(doc(db, path), {
        helpfulCount: increment(1),
      });
      setLiveReviews((prev) =>
        prev.map((r) => (r.id === review.id ? { ...r, helpfulCount: r.helpfulCount + 1 } : r))
      );
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    }
  };

  return (
    <motion.div
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0 }}
      transition={{ duration: 0.2, ease: 'easeOut' }}
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex items-end sm:items-center justify-center p-0 sm:p-4 md:p-8 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={product.title}
    >
      <motion.div
        initial={{ opacity: 0, y: 28, scale: 0.97 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        exit={{ opacity: 0, y: 20, scale: 0.97 }}
        transition={{ duration: 0.26, ease: [0.16, 1, 0.3, 1] }}
        className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-t-3xl sm:rounded-3xl w-full max-w-5xl max-h-[94dvh] sm:max-h-[92vh] overflow-y-auto pb-[env(safe-area-inset-bottom)] shadow-[0_32px_90px_-20px_rgba(0,0,0,0.85)]"
      >
        <div className="sticky top-0 z-10 bg-[#FFFDF9]/95 backdrop-blur-md border-b border-[#DFD3C3] px-5 sm:px-6 py-3.5 sm:py-4 flex items-center justify-between gap-4">
          <div className="text-xs text-[#624B3B] flex items-center gap-2 truncate">
            <span>{product.category}</span>
            <span aria-hidden="true">/</span>
            <span>{product.vendorName}</span>
            <span aria-hidden="true">/</span>
            <span className="text-[#231108] font-medium truncate">{product.title}</span>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#624B3B] hover:text-[#231108] rounded-lg hover:bg-[#EDE3D4] transition-colors cursor-pointer"
            aria-label="Close product details"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Contiguous Product Module */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-8 p-6 md:p-8">
          <div className="lg:col-span-7">
            <div className="aspect-[4/3] w-full bg-[#F5EFE6] rounded-2xl overflow-hidden border border-[#DFD3C3]">
              <AnimatePresence mode="wait">
                <motion.div
                  key={galleryUrls[activePhotoIndex] || product.imageUrl || 'visual'}
                  initial={{ opacity: 0, scale: 1.02 }}
                  animate={{ opacity: 1, scale: 1 }}
                  exit={{ opacity: 0 }}
                  transition={{ duration: 0.22, ease: 'easeOut' }}
                  className="w-full h-full"
                >
                  <ProductVisual
                    imageUrl={galleryUrls[activePhotoIndex] || product.imageUrl}
                    visualVariant={product.visualVariant}
                    title={product.title}
                    category={product.category}
                    className="w-full h-full object-cover"
                  />
                </motion.div>
              </AnimatePresence>
            </div>

            {galleryUrls.length > 1 && (
              <div className="mt-3 flex items-center gap-2.5 overflow-x-auto pb-1">
                {galleryUrls.map((url, idx) => (
                  <button
                    key={`${product.id}-photo-${idx}`}
                    type="button"
                    onClick={() => setActivePhotoIndex(idx)}
                    className={`w-20 h-16 shrink-0 rounded-xl overflow-hidden bg-[#F5EFE6] border transition-all cursor-pointer ${
                      idx === activePhotoIndex
                        ? 'border-[#B85312] ring-1 ring-[#B85312]'
                        : 'border-[#D4C5B2] opacity-75 hover:opacity-100'
                    }`}
                    aria-label={`View photo ${idx + 1} of ${product.title}`}
                  >
                    <img
                      src={url}
                      alt={`${product.title} view ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            <div className="mt-6 pt-6 border-t border-[#DFD3C3] grid grid-cols-3 gap-4 text-sm">
              <div>
                <p className="text-xs text-[#624B3B]">Dispatch Origin</p>
                <p className="mt-1 font-medium text-[#231108]">
                  {product.originCity}, {product.originCountry}
                </p>
              </div>
              <div>
                <p className="text-xs text-[#624B3B]">Parcel Weight</p>
                <p className="mt-1 font-medium text-[#231108] tabular-nums">
                  {product.shippingWeightKg.toFixed(1)} kg
                </p>
              </div>
              <div>
                <p className="text-xs text-[#624B3B]">Availability</p>
                <p className="mt-1 font-medium text-[#231108] tabular-nums">
                  {activeStock > 0 ? `${activeStock} in stock` : 'Out of stock'}
                </p>
              </div>
            </div>
          </div>

          <div className="lg:col-span-5 flex flex-col justify-between">
            <div>
              <p className="text-xs tracking-[0.12em] uppercase text-[#B85312]">
                {product.vendorName} · {product.originCountry}
              </p>
              <h2 className="mt-2 text-2xl md:text-3xl font-semibold text-[#231108] leading-tight">
                {product.title}
              </h2>

              <div className="mt-3 flex items-center gap-3 text-sm">
                <div className="flex items-center gap-1 text-[#231108]">
                  <Star className="w-4 h-4 fill-[#B85312] text-[#B85312]" />
                  <span className="font-semibold tabular-nums">{avgRating.toFixed(1)}</span>
                </div>
                <span className="text-[#7A6252]">·</span>
                <span className="text-[#624B3B] tabular-nums">
                  {combinedReviews.length} verified reviews
                </span>
              </div>

              <div className="mt-5 pb-5 border-b border-[#DFD3C3]">
                <p className="text-2xl font-semibold text-[#231108] font-mono-data">
                  {formatMoneyFromUsdCents(activePriceUsdCents, currency)}
                </p>
                {currency !== 'USD' && (
                  <p className="mt-1 text-xs text-[#624B3B] tabular-nums">
                    Settlement equivalent: {formatMoneyFromUsdCents(activePriceUsdCents, 'USD')} USD
                  </p>
                )}
              </div>

              {variations.length > 0 && (
                <div className="mt-5 pb-5 border-b border-[#DFD3C3] space-y-2.5">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-[#624B3B]">
                      Selected Option:{' '}
                      <strong className="text-[#231108]">
                        {selectedVariation?.label || 'Choose an option'}
                      </strong>
                    </span>
                    <span className="text-[#B85312] tabular-nums">
                      {variations.length} {variations.length === 1 ? 'option' : 'options'}
                    </span>
                  </div>
                  <div className="grid grid-cols-2 gap-2 max-h-44 overflow-y-auto pr-1">
                    {variations.map((variation) => {
                      const isSelected = variation.id === selectedVariation?.id;
                      return (
                        <button
                          key={variation.id}
                          type="button"
                          onClick={() => handleSelectVariation(variation)}
                          className={`p-2 rounded-xl border text-left flex items-center gap-2.5 transition-all cursor-pointer ${
                            isSelected
                              ? 'border-[#B85312] bg-[#B85312]/12'
                              : 'border-[#D4C5B2] bg-[#F5EFE6] hover:border-[#B85312]/60'
                          } ${variation.stock === 0 ? 'opacity-55' : ''}`}
                        >
                          {variation.imageUrl && (
                            <img
                              src={variation.imageUrl}
                              alt={variation.label}
                              referrerPolicy="no-referrer"
                              className="w-9 h-9 rounded-lg object-cover shrink-0 border border-[#DFD3C3]"
                            />
                          )}
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-semibold text-[#231108] truncate">
                              {variation.label}
                            </p>
                            <p className="text-[11px] font-mono-data text-[#624B3B] truncate">
                              {variation.stock === 0
                                ? 'Sold out'
                                : formatMoneyFromUsdCents(variation.priceUsdCents, currency)}
                            </p>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <p className="mt-5 text-[15px] leading-relaxed text-[#4A3527]">
                {product.description}
              </p>

              {product.specs && product.specs.length > 0 && (
                <div className="mt-5">
                  <h3 className="text-xs tracking-[0.12em] uppercase text-[#B85312] mb-2.5">
                    Specifications
                  </h3>
                  <dl className="bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl divide-y divide-[#DFD3C3] overflow-hidden">
                    {product.specs.map((spec, index) => (
                      <div
                        key={`${spec.label}-${index}`}
                        className="flex items-start justify-between gap-4 px-3.5 py-2.5 text-xs"
                      >
                        <dt className="text-[#624B3B] shrink-0 max-w-[44%]">{spec.label}</dt>
                        <dd className="text-[#231108] font-medium text-right tabular-nums break-words">
                          {spec.value}
                        </dd>
                      </div>
                    ))}
                  </dl>
                </div>
              )}

              {/* Shipping Estimator */}
              <div className="mt-6 p-4 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl text-sm">
                <div className="flex items-center justify-between gap-2">
                  <span className="flex items-center gap-2 font-medium text-[#231108]">
                    <Globe className="w-4 h-4 text-[#B85312]" />
                    To {destinationCountry}
                  </span>
                  <span className="font-mono-data font-medium text-[#231108]">
                    {shippingPreview.freeShippingApplied
                      ? 'Complimentary'
                      : formatMoneyFromUsdCents(shippingPreview.shippingUsdCents, currency)}
                  </span>
                </div>
                <div className="mt-1.5 flex items-center gap-2 text-xs text-[#624B3B]">
                  <Truck className="w-3.5 h-3.5" />
                  <span>
                    {shippingPreview.carrier} · Delivery in {shippingPreview.etaLabel}
                  </span>
                </div>
              </div>
            </div>

            <div className="mt-6 pt-6 border-t border-[#DFD3C3]">
              <div className="flex items-center gap-4">
                <div className="flex items-center border border-[#D4C5B2] bg-[#F5EFE6] rounded-xl overflow-hidden">
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.max(1, q - 1))}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#231108] hover:bg-[#EDE3D4] transition-colors cursor-pointer"
                    aria-label="Decrease quantity"
                  >
                    <Minus className="w-4 h-4" />
                  </button>
                  <span className="w-10 text-center text-sm font-medium tabular-nums text-[#231108]">
                    {quantity}
                  </span>
                  <button
                    type="button"
                    onClick={() => setQuantity((q) => Math.min(Math.max(1, activeStock), q + 1))}
                    className="min-h-[44px] min-w-[44px] flex items-center justify-center text-[#231108] hover:bg-[#EDE3D4] transition-colors cursor-pointer"
                    aria-label="Increase quantity"
                  >
                    <Plus className="w-4 h-4" />
                  </button>
                </div>

                <button
                  type="button"
                  disabled={activeStock === 0}
                  onClick={() => {
                    onAddToCart(product, quantity, selectedVariation || undefined);
                    onClose();
                  }}
                  className="flex-1 py-3 px-5 min-h-[44px] bg-[#F5EFE6] border border-[#D4C5B2] text-[#231108] text-sm font-medium rounded-xl hover:border-[#B85312] disabled:opacity-40 transition-colors whitespace-nowrap cursor-pointer"
                >
                  {activeStock === 0 ? 'Sold Out' : 'Add to Bag'}
                </button>
              </div>

              <button
                type="button"
                disabled={activeStock === 0}
                onClick={() => onBuyNow(product, quantity, selectedVariation || undefined)}
                className="mt-3 w-full py-3.5 px-5 min-h-[48px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] disabled:opacity-40 transition-all cursor-pointer"
              >
                Buy Now · {formatMoneyFromUsdCents(activePriceUsdCents * quantity, currency)}
              </button>

              {onMessageSeller && (
                <button
                  type="button"
                  onClick={() => onMessageSeller(product)}
                  className="mt-2.5 w-full py-3 px-4 min-h-[44px] inline-flex items-center justify-center gap-2 bg-[#F5EFE6] border border-[#D4C5B2] text-[#231108] text-xs font-medium rounded-xl hover:border-[#B85312] transition-colors whitespace-nowrap cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5 text-[#B85312]" />
                  <span>
                    {firebaseUser?.uid === product.vendorId
                      ? 'Open Buyer Messages'
                      : 'Message Seller · End-to-End Encrypted'}
                  </span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Customer Reviews Section */}
        <div className="border-t border-[#DFD3C3] px-6 md:px-8 py-8">
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
            <div className="lg:col-span-5">
              <h3 className="text-xl font-semibold text-[#231108]">Customer Reviews</h3>
              <p className="mt-1 text-sm text-[#624B3B]">
                Feedback from verified international buyers across {combinedReviews.length} reviews.
              </p>

              <form onSubmit={handleReviewSubmit} className="mt-6 space-y-4 bg-[#F5EFE6] p-5 border border-[#DFD3C3] rounded-2xl">
                <p className="text-sm font-semibold text-[#231108]">Write a Review</p>
                {firebaseUser && !checkingPurchase && !qualifyingOrderId ? (
                  <p className="text-xs text-[#624B3B] leading-relaxed">
                    Reviews and feedback are restricted to verified store buyers. Purchase any item from our store to unlock writing a review.
                  </p>
                ) : (
                  <>
                    <div>
                      <label className="block text-xs text-[#624B3B] mb-1.5">Rating</label>
                      <div className="flex items-center gap-1.5">
                        {[1, 2, 3, 4, 5].map((value) => (
                          <button
                            key={value}
                            type="button"
                            onClick={() => setRating(value)}
                            className="p-1 cursor-pointer"
                            aria-label={`Rate ${value} stars`}
                          >
                            <Star
                              className={`w-5 h-5 ${
                                value <= rating ? 'fill-[#B85312] text-[#B85312]' : 'text-[#8E7664]'
                              }`}
                            />
                          </button>
                        ))}
                      </div>
                    </div>
                    <div>
                      <label htmlFor="rev-title" className="block text-xs text-[#624B3B] mb-1">
                        Headline
                      </label>
                      <input
                        id="rev-title"
                        type="text"
                        value={reviewTitle}
                        onChange={(e) => setReviewTitle(e.target.value)}
                        placeholder="Summary of build quality or delivery"
                        className="w-full px-3 py-2 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                      />
                    </div>
                    <div>
                      <label htmlFor="rev-comment" className="block text-xs text-[#624B3B] mb-1">
                        Review
                      </label>
                      <textarea
                        id="rev-comment"
                        rows={3}
                        value={reviewComment}
                        onChange={(e) => setReviewComment(e.target.value)}
                        placeholder="Share your experience with craftsmanship, voltage, or shipping..."
                        className="w-full px-3 py-2 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                      />
                    </div>
                    {reviewNotice && <p className="text-xs text-[#B85312]">{reviewNotice}</p>}
                    <button
                      type="submit"
                      disabled={submittingReview || (Boolean(firebaseUser) && checkingPurchase)}
                      className="w-full py-2.5 px-4 min-h-[44px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-50 transition-colors cursor-pointer"
                    >
                      {firebaseUser
                        ? checkingPurchase
                          ? 'Checking purchase...'
                          : submittingReview
                            ? 'Publishing...'
                            : 'Publish Review'
                        : 'Sign in with Gmail to Review'}
                    </button>
                  </>
                )}
              </form>
            </div>

            <div className="lg:col-span-7 space-y-5">
              {reviewsLoading && (
                <p className="text-sm text-[#624B3B]">Loading customer reviews...</p>
              )}
              {combinedReviews.length === 0 ? (
                <p className="text-sm text-[#624B3B]">No reviews yet for this object.</p>
              ) : (
                combinedReviews.map((review) => (
                  <article key={review.id} className="pb-5 border-b border-[#DFD3C3] last:border-b-0">
                    <div className="flex items-center justify-between gap-4">
                      <div className="flex items-center gap-2 text-xs text-[#624B3B]">
                        <span className="font-semibold text-[#231108]">{review.authorName}</span>
                        {review.verifiedPurchase && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="text-[#B85312]">Verified Buyer</span>
                          </>
                        )}
                        {review.createdAtIso && (
                          <>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">{review.createdAtIso}</span>
                          </>
                        )}
                      </div>
                      <div className="flex items-center gap-0.5">
                        {Array.from({ length: review.rating }).map((_, idx) => (
                          <Star key={idx} className="w-3.5 h-3.5 fill-[#B85312] text-[#B85312]" />
                        ))}
                      </div>
                    </div>
                    <h4 className="mt-2 text-sm font-semibold text-[#231108]">{review.title}</h4>
                    <p className="mt-1 text-sm text-[#4A3527] leading-relaxed">{review.comment}</p>
                    <button
                      type="button"
                      onClick={() => void handleHelpful(review)}
                      className="mt-2 inline-flex items-center gap-1.5 text-xs text-[#624B3B] hover:text-[#231108] transition-colors cursor-pointer"
                    >
                      <ThumbsUp className="w-3.5 h-3.5" />
                      <span className="tabular-nums">Helpful ({review.helpfulCount})</span>
                    </button>
                  </article>
                ))
              )}
            </div>
          </div>
        </div>

        {/* Recommendation Strip inside Modal */}
        {pairedRecommendations.length > 0 && (
          <div className="border-t border-[#DFD3C3] bg-[#F5EFE6]/80 px-6 md:px-8 py-6">
            <h3 className="text-lg font-semibold text-[#231108]">Frequently Paired With</h3>
            <div className="mt-4 grid grid-cols-1 md:grid-cols-3 gap-5">
              {pairedRecommendations.map(({ product: rec, reason }) => (
                <button
                  key={rec.id}
                  type="button"
                  onClick={() => onSelectProduct(rec)}
                  className="text-left bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl p-3 hover:-translate-y-0.5 hover:border-[#B85312]/45 transition-all cursor-pointer"
                >
                  <div className="aspect-[4/3] bg-[#F5EFE6] rounded-xl overflow-hidden">
                    <ProductVisual
                      imageUrl={rec.imageUrl}
                      visualVariant={rec.visualVariant}
                      title={rec.title}
                      category={rec.category}
                    />
                  </div>
                  <p className="mt-2.5 text-[11px] text-[#B85312]">{reason}</p>
                  <p className="mt-0.5 text-sm font-semibold text-[#231108] truncate">
                    {rec.title}
                  </p>
                  <p className="mt-1 text-xs font-mono-data text-[#231108]">
                    {formatMoneyFromUsdCents(rec.priceUsdCents, currency)}
                  </p>
                </button>
              ))}
            </div>
          </div>
        )}
      </motion.div>
    </motion.div>
  );
}
