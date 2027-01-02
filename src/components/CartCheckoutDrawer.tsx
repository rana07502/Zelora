import React, { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { addDoc, collection, doc, getDoc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
import { BookmarkPlus, CheckCircle2, CreditCard, Lock, MapPin, Minus, Plus, ShieldCheck, Trash2, X } from 'lucide-react';
import {
  cleanCardDigits,
  detectCardBrand,
  formatCardNumberDisplay,
  INTERNATIONAL_CARD_NETWORKS,
  tokenizeCardInput,
} from '../lib/cardValidation';
import {
  estimateGlobalShippingUsdCents,
  formatMoneyFromUsdCents,
  GLOBAL_DESTINATIONS,
} from '../lib/currency';
import { db, getUserDocId, handleFirestoreError, OperationType } from '../lib/firebase';
import { generateOrderNumber } from '../lib/orderNumber';
import type { CardBrand, CartItem, CurrencyCode, PaymentGateway } from '../types/marketplace';
import { CardBrandLogo } from './CardBrandLogo';
import { useMarketplaceAuth } from './FirebaseProvider';
import { PaymentCardPreview } from './PaymentCardPreview';
import { ProductVisual } from './ProductVisual';

interface CartCheckoutDrawerProps {
  isOpen: boolean;
  initialStep?: 'bag' | 'checkout';
  cartItems: CartItem[];
  directCheckoutItem?: CartItem | null;
  currency: CurrencyCode;
  destinationCountry: string;
  onChangeDestination: (country: string) => void;
  onClose: () => void;
  onUpdateQty: (productId: string, qty: number) => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onClearDirectItem?: () => void;
  onOrderConfirmed?: (trackingNumber: string) => void;
  onOpenSavedOrders?: () => void;
  onOpenPrivacyPolicy?: () => void;
  onRequireSignIn?: (reason: string) => void;
}

const STORAGE_LOCATION_PRESETS = ['Main Hold', 'Priority Queue', 'Office Batch', 'Warehouse Reserve'];

export function CartCheckoutDrawer({
  isOpen,
  initialStep = 'bag',
  cartItems,
  directCheckoutItem = null,
  currency,
  destinationCountry,
  onChangeDestination,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onClearDirectItem,
  onOrderConfirmed,
  onOpenSavedOrders,
  onOpenPrivacyPolicy,
  onRequireSignIn,
}: CartCheckoutDrawerProps) {
  const {
    firebaseUser,
    userProfile,
    isAccountVerified,
    isAdmin,
    savedCards,
    authBusy,
    authError,
    signInWithGoogle,
    refreshUserWallet,
    refreshProducts,
  } = useMarketplaceAuth();

  const [step, setStep] = useState<'bag' | 'checkout' | 'confirmed' | 'saved'>(initialStep);
  const [storageLocation, setStorageLocation] = useState('Main Hold');
  const [recipientName, setRecipientName] = useState('');
  const [shippingCity, setShippingCity] = useState('');
  const [shippingAddress, setShippingAddress] = useState('');
  const [shippingPostalCode, setShippingPostalCode] = useState('');

  // Payment state
  const [gateway, setGateway] = useState<PaymentGateway>('Card');
  const [selectedCardId, setSelectedCardId] = useState<string>('new');
  const [selectedCardBrand, setSelectedCardBrand] = useState<CardBrand>('Visa');
  const [cardholderName, setCardholderName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expMonth, setExpMonth] = useState('08');
  const [expYear, setExpYear] = useState('2029');
  const [cvc, setCvc] = useState('');
  const [saveCardToAccount, setSaveCardToAccount] = useState(true);

  const [placingOrder, setPlacingOrder] = useState(false);
  const [savingOrder, setSavingOrder] = useState(false);
  const [checkoutError, setCheckoutError] = useState<string | null>(null);
  const [confirmedOrder, setConfirmedOrder] = useState<{
    orderId: string;
    trackingNumber: string;
    totalUsdCents: number;
    carrier: string;
  } | null>(null);
  const [savedOrderSummary, setSavedOrderSummary] = useState<{
    savedOrderId: string;
    storageLocation: string;
    totalUsdCents: number;
    itemCount: number;
  } | null>(null);

  const isDirectBuy = Boolean(directCheckoutItem);
  const activeItems = useMemo(
    () => (directCheckoutItem ? [directCheckoutItem] : cartItems),
    [directCheckoutItem, cartItems]
  );

  const subtotalUsdCents = useMemo(
    () =>
      Math.round(
        activeItems.reduce(
          (sum, item) =>
            sum +
            (item.variation ? item.variation.priceUsdCents : item.product.priceUsdCents) *
              item.quantity,
          0
        )
      ),
    [activeItems]
  );

  const totalWeightKg = useMemo(
    () => activeItems.reduce((sum, item) => sum + item.product.shippingWeightKg * item.quantity, 0),
    [activeItems]
  );

  const shippingInfo = useMemo(
    () => estimateGlobalShippingUsdCents(destinationCountry, totalWeightKg, subtotalUsdCents),
    [destinationCountry, totalWeightKg, subtotalUsdCents]
  );

  const totalUsdCents = Math.round(subtotalUsdCents + shippingInfo.shippingUsdCents);

  const startCheckout = () => {
    setCheckoutError(null);
    if (!firebaseUser || !isAccountVerified) {
      if (onRequireSignIn) {
        onRequireSignIn('Sign in to buy products and complete checkout.');
        return;
      }
      if (!firebaseUser) {
        void signInWithGoogle();
        return;
      }
    }
    if (!recipientName && firebaseUser?.displayName) {
      setRecipientName(firebaseUser.displayName);
    }
    if (!shippingCity && userProfile?.defaultCity) setShippingCity(userProfile.defaultCity);
    if (!shippingAddress && userProfile?.defaultAddress) setShippingAddress(userProfile.defaultAddress);
    if (!shippingPostalCode && userProfile?.defaultPostalCode) {
      setShippingPostalCode(userProfile.defaultPostalCode);
    }
    if (savedCards.length > 0 && selectedCardId === 'new') {
      const def = savedCards.find((c) => c.isDefault) || savedCards[0];
      setSelectedCardId(def.id);
    }
    setStep('checkout');
  };

  useEffect(() => {
    if (!isOpen) return;
    setCheckoutError(null);
    if (initialStep === 'checkout' && activeItems.length > 0) {
      if (!firebaseUser || !isAccountVerified) {
        if (isDirectBuy) {
          onClearDirectItem?.();
          onClose();
        } else {
          setStep('bag');
        }
        return;
      }
      if (!recipientName && firebaseUser?.displayName) {
        setRecipientName(firebaseUser.displayName);
      }
      if (!shippingCity && userProfile?.defaultCity) setShippingCity(userProfile.defaultCity);
      if (!shippingAddress && userProfile?.defaultAddress) {
        setShippingAddress(userProfile.defaultAddress);
      }
      if (!shippingPostalCode && userProfile?.defaultPostalCode) {
        setShippingPostalCode(userProfile.defaultPostalCode);
      }
      if (savedCards.length > 0 && selectedCardId === 'new') {
        const def = savedCards.find((c) => c.isDefault) || savedCards[0];
        setSelectedCardId(def.id);
      }
      setStep('checkout');
    } else {
      setStep('bag');
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isOpen, initialStep]);

  const activeBrand = detectCardBrand(cardNumber, selectedCardBrand);

  const handleSaveOrderToLocation = async () => {
    setCheckoutError(null);
    if (!firebaseUser || !isAccountVerified) {
      if (onRequireSignIn) {
        onRequireSignIn('Sign in to save orders for later.');
        return;
      }
      await signInWithGoogle();
      return;
    }
    if (activeItems.length === 0) {
      setCheckoutError('Your shopping bag is empty.');
      return;
    }

    const chosenLocation = storageLocation.trim().slice(0, 80) || 'Main Hold';
    const existingCard = savedCards.find((c) => c.id === selectedCardId) || savedCards[0];

    let paymentBrand: string = gateway;
    let paymentLast4 = '';
    if (gateway === 'Card') {
      paymentBrand = existingCard?.brand || activeBrand || 'Card';
      paymentLast4 = existingCard?.last4 || (cardNumber.length >= 4 ? cardNumber.slice(-4) : '');
    } else if (gateway === 'GooglePay') {
      paymentBrand = 'Google Pay';
      paymentLast4 = 'GPAY';
    } else if (gateway === 'ApplePay') {
      paymentBrand = 'Apple Pay';
      paymentLast4 = 'APAY';
    } else {
      paymentBrand = 'SWIFT Wire';
      paymentLast4 = 'WIRE';
    }

    const savedOrderId = generateOrderNumber();
    const vendorIds = Array.from(new Set(activeItems.map((i) => i.product.vendorId)));

    setSavingOrder(true);
    try {
      await setDoc(doc(db, 'users', getUserDocId(firebaseUser), 'savedOrders', savedOrderId), {
        ownerId: firebaseUser.uid,
        ownerEmail: firebaseUser.email || 'buyer@gmail.com',
        storageLocation: chosenLocation,
        recipientName: (recipientName || userProfile?.displayName || firebaseUser.displayName || '')
          .trim()
          .slice(0, 100),
        shippingCountry: destinationCountry,
        shippingCity: (shippingCity || userProfile?.defaultCity || '').trim().slice(0, 80),
        shippingAddress: (shippingAddress || userProfile?.defaultAddress || '').trim().slice(0, 240),
        shippingPostalCode: (shippingPostalCode || userProfile?.defaultPostalCode || '')
          .trim()
          .slice(0, 24),
        items: activeItems.map((i) => ({
          productId: i.product.id,
          title: i.product.title,
          ...(i.variation ? { variationId: i.variation.id, variationLabel: i.variation.label } : {}),
          vendorId: i.product.vendorId,
          vendorName: i.product.vendorName,
          originHub: `${i.product.originCity}, ${i.product.originCountry}`,
          quantity: i.quantity,
          unitPriceUsdCents: i.variation ? i.variation.priceUsdCents : i.product.priceUsdCents,
        })),
        vendorIds,
        currency,
        subtotalUsdCents,
        shippingUsdCents: shippingInfo.shippingUsdCents,
        totalUsdCents,
        paymentGateway: gateway,
        paymentBrand,
        paymentLast4,
        createdAt: serverTimestamp(),
        updatedAt: serverTimestamp(),
      });

      setSavedOrderSummary({
        savedOrderId,
        storageLocation: chosenLocation,
        totalUsdCents,
        itemCount: activeItems.reduce((sum, item) => sum + item.quantity, 0),
      });
      if (isDirectBuy) {
        onClearDirectItem?.();
      } else {
        onClearCart();
      }
      setStep('saved');
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          OperationType.CREATE,
          `users/${getUserDocId(firebaseUser)}/savedOrders/${savedOrderId}`
        );
      } catch {
        // Logged with context
      }
      setCheckoutError('Could not store this order right now. Please sign in and try again.');
    } finally {
      setSavingOrder(false);
    }
  };

  const handlePlaceOrder = async (e: React.FormEvent) => {
    e.preventDefault();
    setCheckoutError(null);

    if (!firebaseUser || !isAccountVerified) {
      if (onRequireSignIn) {
        onRequireSignIn('Sign in to complete your purchase.');
        return;
      }
      const user = await signInWithGoogle();
      if (!user) return;
      return;
    }

    if (activeItems.length === 0) {
      setCheckoutError('Your shopping bag is empty.');
      return;
    }

    if (
      recipientName.trim().length < 2 ||
      shippingCity.trim().length < 2 ||
      shippingAddress.trim().length < 4 ||
      shippingPostalCode.trim().length < 2
    ) {
      setCheckoutError('Please complete all global shipping address fields.');
      return;
    }

    let paymentBrand: string = gateway;
    let paymentLast4 = '0000';

    if (gateway === 'Card') {
      const existingCard = savedCards.find((c) => c.id === selectedCardId);
      if (existingCard && selectedCardId !== 'new') {
        paymentBrand = existingCard.brand;
        paymentLast4 = existingCard.last4;
      } else {
        const tokenized = tokenizeCardInput({
          cardNumber,
          preferredBrand: activeBrand,
          cardholderName: cardholderName || recipientName,
          expMonth: parseInt(expMonth, 10),
          expYear: parseInt(expYear, 10),
          cvc,
          billingCountry: destinationCountry,
        });
        if (tokenized.ok === false) {
          setCheckoutError(tokenized.error);
          return;
        }
        paymentBrand = tokenized.brand;
        paymentLast4 = tokenized.last4;

        if (saveCardToAccount) {
          const cardsPath = `users/${getUserDocId(firebaseUser)}/paymentMethods`;
          try {
            await addDoc(collection(db, cardsPath), {
              ownerId: firebaseUser.uid,
              cardholderName: tokenized.cardholderName,
              brand: tokenized.brand,
              last4: tokenized.last4,
              expMonth: tokenized.expMonth,
              expYear: tokenized.expYear,
              billingCountry: tokenized.billingCountry,
              tokenRef: tokenized.tokenRef,
              isDefault: savedCards.length === 0,
              createdAt: serverTimestamp(),
            });
          } catch (error) {
            try {
              handleFirestoreError(error, OperationType.CREATE, cardsPath);
            } catch {
              // Logged with structured context; continue or surface inline error below
            }
            setCheckoutError('Could not save your card to your account. Please try again or uncheck "Save tokenized card".');
            return;
          }
        }
      }
    } else if (gateway === 'GooglePay') {
      paymentBrand = 'Google Pay';
      paymentLast4 = 'GPAY';
    } else if (gateway === 'ApplePay') {
      paymentBrand = 'Apple Pay';
      paymentLast4 = 'APAY';
    } else {
      paymentBrand = 'SWIFT Wire';
      paymentLast4 = 'WIRE';
    }

    setPlacingOrder(true);
    const trackingNumber = 'PENDING';
    const vendorIds = Array.from(new Set(activeItems.map((i) => i.product.vendorId)));

    // Read live stock before committing so stale cart/localStorage values never fail the order batch
    const pendingStockQtyByPath = new Map<string, number>();
    for (const item of activeItems) {
      if (!item.product.persistedInFirestore) continue;
      const targetPath = item.variation
        ? `products/${item.product.id}/variations/${item.variation.id}`
        : `products/${item.product.id}`;
      pendingStockQtyByPath.set(
        targetPath,
        (pendingStockQtyByPath.get(targetPath) || 0) + item.quantity
      );
    }

    const stockUpdates: { targetRef: ReturnType<typeof doc>; nextStock: number }[] = [];
    for (const [targetPath, totalQty] of pendingStockQtyByPath.entries()) {
      try {
        const segments = targetPath.split('/');
        const targetRef =
          segments.length === 4
            ? doc(db, segments[0], segments[1], segments[2], segments[3])
            : doc(db, segments[0], segments[1]);
        const liveSnap = await getDoc(targetRef);
        if (!liveSnap.exists()) continue;
        const liveStock = Number(liveSnap.data().stock);
        if (!Number.isFinite(liveStock) || liveStock <= 0) continue;
        const nextStock = Math.max(0, Math.floor(liveStock) - totalQty);
        if (nextStock < liveStock) {
          stockUpdates.push({ targetRef, nextStock });
        }
      } catch (stockErr) {
        console.warn(`Skipping live stock update for ${targetPath}:`, stockErr);
      }
    }

    const orderPayload = {
      buyerId: firebaseUser.uid,
      buyerEmail: firebaseUser.email || 'buyer@gmail.com',
      recipientName: recipientName.trim().slice(0, 100),
      shippingCountry: destinationCountry,
      shippingCity: shippingCity.trim().slice(0, 80),
      shippingAddress: shippingAddress.trim().slice(0, 240),
      shippingPostalCode: shippingPostalCode.trim().slice(0, 24),
      items: activeItems.map((i) => ({
        productId: i.product.id,
        title: i.product.title,
        ...(i.variation ? { variationId: i.variation.id, variationLabel: i.variation.label } : {}),
        vendorId: i.product.vendorId,
        vendorName: i.product.vendorName,
        originHub: `${i.product.originCity}, ${i.product.originCountry}`,
        quantity: i.quantity,
        unitPriceUsdCents: i.variation ? i.variation.priceUsdCents : i.product.priceUsdCents,
      })),
      vendorIds,
      currency,
      subtotalUsdCents,
      shippingUsdCents: shippingInfo.shippingUsdCents,
      totalUsdCents,
      paymentGateway: gateway,
      paymentBrand,
      paymentLast4,
      trackingNumber,
      carrier: shippingInfo.carrier,
      status: 'not_placed' as const,
    };

    const triedOrderIds = new Set<string>();
    let orderId = '';
    let lastError: unknown = null;

    try {
      for (let attempt = 0; attempt < 3; attempt += 1) {
        orderId = generateOrderNumber(triedOrderIds);
        triedOrderIds.add(orderId);
        const batch = writeBatch(db);
        const orderRef = doc(db, 'orders', orderId);
        batch.set(orderRef, {
          ...orderPayload,
          createdAt: serverTimestamp(),
          updatedAt: serverTimestamp(),
        });
        for (const update of stockUpdates) {
          batch.update(update.targetRef, {
            stock: update.nextStock,
            updatedAt: serverTimestamp(),
          });
        }
        try {
          await batch.commit();
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          const code =
            err && typeof err === 'object' && 'code' in err
              ? String((err as { code?: unknown }).code)
              : '';
          if (code !== 'already-exists' || attempt === 2) {
            throw err;
          }
        }
      }

      if (lastError) throw lastError;

      setConfirmedOrder({
        orderId,
        trackingNumber,
        totalUsdCents,
        carrier: shippingInfo.carrier,
      });
      if (isDirectBuy) {
        onClearDirectItem?.();
      } else {
        onClearCart();
      }
      setStep('confirmed');
      void refreshUserWallet();
      void refreshProducts();
    } catch (error) {
      try {
        handleFirestoreError(error, OperationType.WRITE, `orders/${orderId}`);
      } catch {
        // Logged with structured context
      }
      setCheckoutError(
        error instanceof Error && error.message.toLowerCase().includes('permission')
          ? 'Order authorization was blocked by security rules. Please refresh and sign in again.'
          : 'Could not complete your order right now. Please check your connection and try again.'
      );
    } finally {
      setPlacingOrder(false);
    }
  };

  return (
    <AnimatePresence>
      {isOpen && (
        <motion.div
          key="cart-drawer-backdrop"
          initial={{ opacity: 0 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0 }}
          transition={{ duration: 0.2, ease: 'easeOut' }}
          onClick={(e) => {
            if (e.target === e.currentTarget) {
              setStep('bag');
              onClearDirectItem?.();
              onClose();
            }
          }}
          className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end"
          role="dialog"
          aria-modal="true"
          aria-label="Shopping Bag and Checkout"
        >
          <motion.div
            key="cart-drawer-panel"
            initial={{ x: '100%' }}
            animate={{ x: 0 }}
            exit={{ x: '100%' }}
            transition={{ type: 'spring', stiffness: 360, damping: 36, mass: 0.9 }}
            className="bg-[#F5EFE6] w-full max-w-lg h-[100dvh] flex flex-col border-l border-[#DFD3C3] shadow-2xl"
          >
            {/* Header */}
            <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-[#DFD3C3] bg-[#FFFDF9] flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-[#231108]">
              {step === 'bag'
                ? 'Shopping Bag'
                : step === 'checkout'
                  ? 'Global Checkout'
                  : step === 'saved'
                    ? 'Order Stored for Later'
                    : 'Order Confirmed'}
            </h2>
            <p className="text-xs text-[#624B3B] mt-0.5">
              Settlement currency: {currency} · Shipping to {destinationCountry}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setStep('bag');
              onClearDirectItem?.();
              onClose();
            }}
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#624B3B] hover:text-[#231108] rounded-lg hover:bg-[#EDE3D4] cursor-pointer"
            aria-label="Close drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <motion.div
          key={step}
          initial={{ opacity: 0, y: 8 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.22, ease: [0.16, 1, 0.3, 1] }}
          className="flex-1 overflow-y-auto px-6 py-6"
        >
          {step === 'saved' && savedOrderSummary ? (
            <div className="space-y-6">
              <div className="p-6 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl space-y-4">
                <div className="flex items-center gap-3 text-[#B85312]">
                  <BookmarkPlus className="w-6 h-6" />
                  <span className="text-sm font-semibold">Saved to Your Order Vault</span>
                </div>
                <div>
                  <h3 className="text-xl font-semibold text-[#231108]">
                    {savedOrderSummary.savedOrderId}
                  </h3>
                  <p className="mt-1.5 text-sm text-[#4A3527]">
                    Stored in{' '}
                    <span className="font-semibold text-[#B85312]">
                      {savedOrderSummary.storageLocation}
                    </span>{' '}
                    ({savedOrderSummary.itemCount}{' '}
                    {savedOrderSummary.itemCount === 1 ? 'item' : 'items'}). Stock is not deducted
                    until you choose to place the order.
                  </p>
                </div>
                <div className="pt-4 border-t border-[#DFD3C3] flex items-center justify-between text-sm">
                  <span className="text-[#624B3B]">Estimated Total</span>
                  <span className="font-mono-data font-semibold text-[#231108]">
                    {formatMoneyFromUsdCents(savedOrderSummary.totalUsdCents, currency)}
                  </span>
                </div>
              </div>

              {onOpenSavedOrders && (
                <button
                  type="button"
                  onClick={() => {
                    setStep('bag');
                    onClose();
                    onOpenSavedOrders();
                  }}
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
                >
                  Open Saved Orders ({savedOrderSummary.storageLocation})
                </button>
              )}
            </div>
          ) : step === 'confirmed' && confirmedOrder ? (
            <div className="space-y-6">
              <div className="p-6 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl">
                <div className="flex items-center gap-3 text-[#B85312]">
                  <CheckCircle2 className="w-6 h-6" />
                  <span className="text-sm font-semibold">
                    Order Received · Placed in Not Placed Queue
                  </span>
                </div>
                <h3 className="mt-4 text-2xl font-semibold text-[#231108]">
                  Order #{confirmedOrder.orderId}
                </h3>
                <p className="mt-2 text-sm text-[#4A3527] leading-relaxed">
                  Your order has been received via {confirmedOrder.carrier} (Estimated delivery:{' '}
                  {shippingInfo.etaLabel}). It is currently in{' '}
                  <span className="font-semibold text-[#231108]">Not Placed</span> while the store
                  owner reviews it and moves it to Dispatched or In Transit.
                </p>

                <div className="mt-5 pt-4 border-t border-[#DFD3C3] flex items-center justify-between text-sm">
                  <span className="text-[#624B3B]">Total Charged</span>
                  <span className="font-mono-data font-semibold text-[#231108]">
                    {formatMoneyFromUsdCents(confirmedOrder.totalUsdCents, currency)}
                  </span>
                </div>
              </div>

              {onOrderConfirmed ? (
                <button
                  type="button"
                  onClick={() => {
                    setStep('bag');
                    onClose();
                    onOrderConfirmed('');
                  }}
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
                >
                  View Order Status
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setStep('bag');
                    onClose();
                  }}
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
                >
                  Continue Shopping
                </button>
              )}
            </div>
          ) : step === 'bag' ? (
            cartItems.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-base font-medium text-[#231108]">Your bag is currently empty.</p>
                <p className="mt-1 text-sm text-[#624B3B]">
                  Explore curated design objects from studios around the world.
                </p>
              </div>
            ) : (
              <div className="space-y-5">
                {cartItems.map(({ product, variation, quantity }) => {
                  const cartKey = variation ? `${product.id}::${variation.id}` : product.id;
                  const unitPrice = variation ? variation.priceUsdCents : product.priceUsdCents;
                  return (
                    <div
                      key={cartKey}
                      className="flex gap-4 pb-5 border-b border-[#DFD3C3] last:border-b-0"
                    >
                      <div className="w-24 h-20 bg-[#FFFDF9] border border-[#DFD3C3] rounded-xl shrink-0 overflow-hidden">
                        <ProductVisual
                          imageUrl={variation?.imageUrl || product.imageUrl}
                          visualVariant={product.visualVariant}
                          title={variation ? `${product.title} - ${variation.label}` : product.title}
                          category={product.category}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#231108] truncate">
                            {product.title}
                          </h3>
                          <button
                            type="button"
                            onClick={() => onRemoveItem(cartKey)}
                            className="text-[#624B3B] hover:text-[#A0460E] p-1 cursor-pointer"
                            aria-label={`Remove ${product.title}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        {variation && (
                          <p className="text-xs font-medium text-[#B85312]">
                            Option: {variation.label}
                          </p>
                        )}
                        <p className="text-xs text-[#624B3B]">
                          {product.vendorName} · Ships from {product.originCountry}
                        </p>
                        <div className="mt-3 flex items-center justify-between">
                          <div className="flex items-center border border-[#D4C5B2] bg-[#FFFDF9] rounded-xl overflow-hidden">
                            <button
                              type="button"
                              onClick={() => onUpdateQty(cartKey, quantity - 1)}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-[#231108] hover:bg-[#EDE3D4] cursor-pointer"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-8 text-center text-xs font-medium tabular-nums text-[#231108]">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => onUpdateQty(cartKey, quantity + 1)}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-[#231108] hover:bg-[#EDE3D4] cursor-pointer"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <span className="text-sm font-mono-data font-medium text-[#231108]">
                            {formatMoneyFromUsdCents(unitPrice * quantity, currency)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {isAdmin && (
                  <div className="pt-4 border-t border-[#DFD3C3] space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-[#231108] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#B85312]" />
                        <span>Storage Location (for Save Order)</span>
                      </label>
                    </div>
                    <div className="flex flex-wrap gap-1.5">
                      {STORAGE_LOCATION_PRESETS.map((loc) => (
                        <button
                          key={loc}
                          type="button"
                          onClick={() => setStorageLocation(loc)}
                          className={`px-2.5 py-1 text-[11px] rounded-lg border transition-colors cursor-pointer ${
                            storageLocation === loc
                              ? 'border-[#B85312] bg-[#B85312]/12 text-[#B85312] font-medium'
                              : 'border-[#D4C5B2] bg-[#FFFDF9] text-[#624B3B] hover:text-[#231108]'
                          }`}
                        >
                          {loc}
                        </button>
                      ))}
                    </div>
                    <input
                      type="text"
                      maxLength={80}
                      value={storageLocation}
                      onChange={(e) => setStorageLocation(e.target.value)}
                      placeholder="Custom location (e.g. Main Hold, Lahore Hub)"
                      className="w-full px-3 py-2 text-xs text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                    />
                    {checkoutError && (
                      <p className="text-xs text-[#196432]">{checkoutError}</p>
                    )}
                  </div>
                )}
              </div>
            )
          ) : (
            <form id="checkout-form" onSubmit={handlePlaceOrder} className="space-y-6">
              {!firebaseUser && (
                <div className="p-4 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl">
                  <p className="text-sm font-semibold text-[#231108]">
                    Sign in with Gmail to complete your order
                  </p>
                  <p className="mt-1 text-xs text-[#624B3B]">
                    Your receipt, saved payment cards, and global shipment tracking stay linked to your Google account.
                  </p>
                  {authError && (
                    <p className="mt-3 text-xs text-[#196432] bg-[#ECFDF5] px-3 py-2 border border-[#B85312]/45 rounded-xl">
                      {authError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void signInWithGoogle()}
                    className="mt-3 w-full py-2.5 px-4 min-h-[44px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-60 cursor-pointer"
                  >
                    {authBusy ? 'Signing in...' : 'Continue with Google / Gmail'}
                  </button>
                </div>
              )}

              {/* Global Shipping Destination */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#231108]">1. Global Shipping Address</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#624B3B] mb-1">Destination Country</label>
                    <select
                      value={destinationCountry}
                      onChange={(e) => onChangeDestination(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                    >
                      {GLOBAL_DESTINATIONS.map((dest) => (
                        <option key={dest.name} value={dest.name} className="bg-[#FFFDF9] text-[#231108]">
                          {dest.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#624B3B] mb-1">Recipient Full Name</label>
                    <input
                      type="text"
                      required
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#624B3B] mb-1">City / Province</label>
                    <input
                      type="text"
                      required
                      value={shippingCity}
                      onChange={(e) => setShippingCity(e.target.value)}
                      placeholder="e.g. London, Tokyo, Lahore"
                      className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#624B3B] mb-1">Postal / ZIP Code</label>
                    <input
                      type="text"
                      required
                      value={shippingPostalCode}
                      onChange={(e) => setShippingPostalCode(e.target.value)}
                      placeholder="Postal code"
                      className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#624B3B] mb-1">Street Address</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress}
                    onChange={(e) => setShippingAddress(e.target.value)}
                    placeholder="Street, apartment, or suite number"
                    className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#FFFDF9] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                  />
                </div>
              </div>

              {/* Secure Payment Gateway */}
              <div className="space-y-3 pt-4 border-t border-[#DFD3C3]">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#231108]">2. Secure Payment Gateway</h3>
                  <span className="inline-flex items-center gap-1 text-xs text-[#624B3B]">
                    <Lock className="w-3.5 h-3.5 text-[#B85312]" />
                    Tokenized TLS
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5 bg-[#FFFDF9] p-1 border border-[#DFD3C3] rounded-xl">
                  {(['Card', 'GooglePay', 'ApplePay', 'BankWire'] as PaymentGateway[]).map((gw) => (
                    <button
                      key={gw}
                      type="button"
                      onClick={() => setGateway(gw)}
                      className={`py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        gateway === gw
                          ? 'bg-[#B85312] text-white font-semibold'
                          : 'text-[#624B3B] hover:text-[#231108]'
                      }`}
                    >
                      {gw === 'Card'
                        ? 'Card'
                        : gw === 'GooglePay'
                          ? 'G Pay'
                          : gw === 'ApplePay'
                            ? 'Apple Pay'
                            : 'Wire'}
                    </button>
                  ))}
                </div>

                {gateway === 'Card' ? (
                  <div className="space-y-3 bg-[#FFFDF9] p-4 border border-[#DFD3C3] rounded-2xl">
                    {savedCards.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-[#624B3B]">Saved Payment Cards</p>
                        {savedCards.map((card) => (
                          <label
                            key={card.id}
                            className={`flex items-center justify-between p-2.5 border rounded-xl cursor-pointer text-sm ${
                              selectedCardId === card.id
                                ? 'border-[#B85312] bg-[#B85312]/10'
                                : 'border-[#DFD3C3] bg-[#F5EFE6]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <input
                                type="radio"
                                name="savedCard"
                                checked={selectedCardId === card.id}
                                onChange={() => setSelectedCardId(card.id)}
                              />
                              <CreditCard className="w-4 h-4 text-[#B85312]" />
                              <span className="font-medium text-[#231108]">{card.brand}</span>
                              <span className="font-mono-data text-xs text-[#624B3B]">
                                •••• {card.last4}
                              </span>
                            </span>
                            <span className="text-xs text-[#624B3B] tabular-nums">
                              {String(card.expMonth).padStart(2, '0')}/{card.expYear}
                            </span>
                          </label>
                        ))}
                        <label
                          className={`flex items-center gap-2.5 p-2.5 border rounded-xl cursor-pointer text-sm ${
                            selectedCardId === 'new'
                              ? 'border-[#B85312] bg-[#B85312]/10'
                              : 'border-[#DFD3C3] bg-[#F5EFE6]'
                          }`}
                        >
                          <input
                            type="radio"
                            name="savedCard"
                            checked={selectedCardId === 'new'}
                            onChange={() => setSelectedCardId('new')}
                          />
                          <span className="font-medium text-[#231108]">Add a new payment card</span>
                        </label>
                      </div>
                    )}

                    {(savedCards.length === 0 || selectedCardId === 'new') && (
                      <div className="space-y-4 pt-1">
                        <PaymentCardPreview
                          brand={activeBrand}
                          cardNumber={cardNumber}
                          cardholderName={cardholderName || recipientName}
                          expMonth={expMonth}
                          expYear={expYear}
                          billingCountry={destinationCountry}
                        />

                        <div>
                          <label className="block text-xs text-[#624B3B] mb-1.5">
                            Select International Card Network
                          </label>
                          <div className="grid grid-cols-4 gap-2">
                            {INTERNATIONAL_CARD_NETWORKS.map((net) => (
                              <button
                                key={net.brand}
                                type="button"
                                aria-label={net.label}
                                title={net.label}
                                onClick={() => setSelectedCardBrand(net.brand)}
                                className={`py-2 px-2 min-h-[44px] flex items-center justify-center border rounded-xl transition-all cursor-pointer ${
                                  activeBrand === net.brand
                                    ? 'border-[#B85312] bg-[#EFE5D7] ring-2 ring-[#B85312]/30'
                                    : 'border-[#D4C5B2] bg-[#F5EFE6] hover:border-[#B85312]/60'
                                }`}
                              >
                                <CardBrandLogo brand={net.brand} size="md" />
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs text-[#624B3B] mb-1">
                            Cardholder Name
                          </label>
                          <input
                            type="text"
                            value={cardholderName}
                            onChange={(e) => setCardholderName(e.target.value)}
                            placeholder={recipientName || 'Name on card'}
                            className="w-full px-3 py-2 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs text-[#624B3B]">
                              Card Number (Any 4–19 digits)
                            </label>
                            <CardBrandLogo brand={activeBrand} size="sm" />
                          </div>
                          <input
                            type="text"
                            inputMode="numeric"
                            value={formatCardNumberDisplay(cardNumber)}
                            onChange={(e) => {
                              const cleaned = cleanCardDigits(e.target.value);
                              setCardNumber(cleaned);
                              setSelectedCardBrand(detectCardBrand(cleaned, selectedCardBrand));
                            }}
                            placeholder="Any card number (e.g. 4242 4242 4242 4242 or 4 digits)"
                            className="w-full px-3 py-2 text-sm font-mono-data text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-3">
                          <div>
                            <label className="block text-xs text-[#624B3B] mb-1">Exp Month</label>
                            <input
                              type="number"
                              min={1}
                              max={12}
                              value={expMonth}
                              onChange={(e) => setExpMonth(e.target.value)}
                              className="w-full px-3 py-2 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#624B3B] mb-1">Exp Year</label>
                            <input
                              type="number"
                              min={2025}
                              max={2050}
                              value={expYear}
                              onChange={(e) => setExpYear(e.target.value)}
                              className="w-full px-3 py-2 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#624B3B] mb-1">CVC</label>
                            <input
                              type="password"
                              inputMode="numeric"
                              maxLength={4}
                              value={cvc}
                              onChange={(e) => setCvc(e.target.value.replace(/\D/g, ''))}
                              placeholder="123"
                              className="w-full px-3 py-2 text-sm font-mono-data text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                            />
                          </div>
                        </div>
                        <label className="flex items-center gap-2 text-xs text-[#4A3527] cursor-pointer">
                          <input
                            type="checkbox"
                            checked={saveCardToAccount}
                            onChange={(e) => setSaveCardToAccount(e.target.checked)}
                          />
                          <span>Save tokenized card (last 4 digits only) to my Google account</span>
                        </label>
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="p-4 bg-[#FFFDF9] border border-[#DFD3C3] rounded-2xl text-xs text-[#4A3527]">
                    <p className="font-medium text-[#231108]">
                      {gateway === 'GooglePay'
                        ? 'Google Pay Express Settlement'
                        : gateway === 'ApplePay'
                          ? 'Apple Pay Express Settlement'
                          : 'SWIFT International Bank Wire'}
                    </p>
                    <p className="mt-1 text-[#624B3B]">
                      {gateway === 'BankWire'
                        ? 'Sandbox wire settlement reference will be generated on your order receipt.'
                        : 'Sandbox multi-currency gateway authorization with zero foreign-transaction markup.'}
                    </p>
                  </div>
                )}
                <p className="text-[11px] text-[#624B3B]">
                  Checkout runs in sandbox gateway mode: orders, tokenized card last-4 details, and tracking records are saved without moving real bank funds.
                </p>
              </div>

              {checkoutError && (
                <p className="text-xs text-[#196432] bg-[#ECFDF5] px-3 py-2.5 border border-[#B85312]/45 rounded-xl">
                  {checkoutError}
                </p>
              )}
            </form>
          )}
        </motion.div>

        {/* Footer Summary */}
        {step !== 'confirmed' && step !== 'saved' && activeItems.length > 0 && (
          <div className="px-5 sm:px-6 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] border-t border-[#DFD3C3] bg-[#FFFDF9] space-y-3">
            <div className="flex items-center justify-between text-xs text-[#624B3B]">
              <span>Subtotal ({activeItems.reduce((a, b) => a + b.quantity, 0)} items)</span>
              <span className="font-mono-data text-[#231108]">
                {formatMoneyFromUsdCents(subtotalUsdCents, currency)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-[#624B3B]">
              <span>
                Global Express ({destinationCountry} · {shippingInfo.etaLabel})
              </span>
              <span className="font-mono-data text-[#231108]">
                {shippingInfo.freeShippingApplied
                  ? 'Complimentary'
                  : formatMoneyFromUsdCents(shippingInfo.shippingUsdCents, currency)}
              </span>
            </div>
            <div className="pt-2 border-t border-[#DFD3C3] flex items-center justify-between text-base font-semibold text-[#231108]">
              <span>Total</span>
              <span className="font-mono-data">
                {formatMoneyFromUsdCents(totalUsdCents, currency)}
              </span>
            </div>

            {step === 'bag' ? (
              <div className="space-y-2.5">
                <button
                  type="button"
                  onClick={startCheckout}
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#B85312] text-white text-sm font-semibold rounded-[4px] hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
                >
                  {!firebaseUser
                    ? 'Sign in to Checkout'
                    : !isAccountVerified
                      ? 'Verify Account to Checkout'
                      : 'Proceed to Global Checkout'}
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={savingOrder}
                    onClick={() => void handleSaveOrderToLocation()}
                    className="w-full py-3 px-4 min-h-[44px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-[#231108] text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <BookmarkPlus className="w-4 h-4 text-[#B85312]" />
                    <span>
                      {savingOrder
                        ? 'Saving Order...'
                        : `Store Order in "${storageLocation.trim() || 'Main Hold'}" (Place Later)`}
                    </span>
                  </button>
                )}
              </div>
            ) : (
              <div className="space-y-2.5">
                <div className="flex gap-3">
                  <button
                    type="button"
                    onClick={() => {
                      if (isDirectBuy) {
                        setStep('bag');
                        onClearDirectItem?.();
                        onClose();
                      } else {
                        setStep('bag');
                      }
                    }}
                    className="px-4 py-3 min-h-[48px] border border-[#D4C5B2] bg-[#F5EFE6] text-sm font-medium text-[#231108] rounded-xl hover:border-[#B85312]/60 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    form="checkout-form"
                    disabled={placingOrder || savingOrder}
                    className="flex-1 py-3 px-5 min-h-[48px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
                  >
                    <ShieldCheck className="w-4 h-4" />
                    <span>
                      {placingOrder
                        ? 'Authorizing...'
                        : firebaseUser
                          ? `Pay ${formatMoneyFromUsdCents(totalUsdCents, currency)}`
                          : 'Sign in with Gmail & Pay'}
                    </span>
                  </button>
                </div>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={placingOrder || savingOrder}
                    onClick={() => void handleSaveOrderToLocation()}
                    className="w-full py-2.5 px-4 min-h-[42px] bg-[#F5EFE6] border border-[#D4C5B2] hover:border-[#B85312] text-[#231108] text-xs font-medium rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5 text-[#B85312]" />
                    <span>
                      {savingOrder
                        ? 'Storing Order...'
                        : `Store Order in "${storageLocation.trim() || 'Main Hold'}" Instead`}
                    </span>
                  </button>
                )}
                <p className="text-[11px] text-[#624B3B] text-center leading-relaxed">
                  Your contact and delivery details are used only to fulfill this order and are
                  never sold.{' '}
                  {onOpenPrivacyPolicy && (
                    <button
                      type="button"
                      onClick={() => {
                        onClose();
                        onOpenPrivacyPolicy();
                      }}
                      className="text-[#B85312] underline underline-offset-2 font-medium cursor-pointer"
                    >
                      Privacy Policy
                    </button>
                  )}
                </p>
              </div>
            )}
          </div>
        )}
          </motion.div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
