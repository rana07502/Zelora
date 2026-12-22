import React, { useEffect, useMemo, useState } from 'react';
import { addDoc, collection, doc, serverTimestamp, setDoc, writeBatch } from 'firebase/firestore';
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
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
import type { CardBrand, CartItem, CurrencyCode, PaymentGateway } from '../types/marketplace';
import { CardBrandLogo } from './CardBrandLogo';
import { useMarketplaceAuth } from './FirebaseProvider';
import { PaymentCardPreview } from './PaymentCardPreview';
import { ProductVisual } from './ProductVisual';

interface CartCheckoutDrawerProps {
  isOpen: boolean;
  initialStep?: 'bag' | 'checkout';
  cartItems: CartItem[];
  currency: CurrencyCode;
  destinationCountry: string;
  onChangeDestination: (country: string) => void;
  onClose: () => void;
  onUpdateQty: (productId: string, qty: number) => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onOrderConfirmed?: (trackingNumber: string) => void;
  onOpenSavedOrders?: () => void;
}

const STORAGE_LOCATION_PRESETS = ['Main Hold', 'Priority Queue', 'Office Batch', 'Warehouse Reserve'];

export function CartCheckoutDrawer({
  isOpen,
  initialStep = 'bag',
  cartItems,
  currency,
  destinationCountry,
  onChangeDestination,
  onClose,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onOrderConfirmed,
  onOpenSavedOrders,
}: CartCheckoutDrawerProps) {
  const {
    firebaseUser,
    userProfile,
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

  const subtotalUsdCents = useMemo(
    () =>
      cartItems.reduce(
        (sum, item) =>
          sum + (item.variation ? item.variation.priceUsdCents : item.product.priceUsdCents) * item.quantity,
        0
      ),
    [cartItems]
  );

  const totalWeightKg = useMemo(
    () => cartItems.reduce((sum, item) => sum + item.product.shippingWeightKg * item.quantity, 0),
    [cartItems]
  );

  const shippingInfo = useMemo(
    () => estimateGlobalShippingUsdCents(destinationCountry, totalWeightKg, subtotalUsdCents),
    [destinationCountry, totalWeightKg, subtotalUsdCents]
  );

  const totalUsdCents = subtotalUsdCents + shippingInfo.shippingUsdCents;

  const startCheckout = () => {
    setCheckoutError(null);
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
    if (initialStep === 'checkout' && cartItems.length > 0) {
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

  if (!isOpen) return null;

  const activeBrand = detectCardBrand(cardNumber, selectedCardBrand);

  const handleSaveOrderToLocation = async () => {
    setCheckoutError(null);
    if (!firebaseUser) {
      await signInWithGoogle();
      return;
    }
    if (cartItems.length === 0) {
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

    const savedOrderId = `SAV-${Date.now().toString(36).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;
    const vendorIds = Array.from(new Set(cartItems.map((i) => i.product.vendorId)));

    setSavingOrder(true);
    try {
      await setDoc(doc(db, 'users', firebaseUser.uid, 'savedOrders', savedOrderId), {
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
        items: cartItems.map((i) => ({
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
        itemCount: cartItems.reduce((sum, item) => sum + item.quantity, 0),
      });
      onClearCart();
      setStep('saved');
    } catch (error) {
      try {
        handleFirestoreError(
          error,
          OperationType.CREATE,
          `users/${firebaseUser.uid}/savedOrders/${savedOrderId}`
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

    if (!firebaseUser) {
      const user = await signInWithGoogle();
      if (!user) return;
      return;
    }

    if (cartItems.length === 0) {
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
          const cardsPath = `users/${firebaseUser.uid}/paymentMethods`;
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
    const orderId = `ORD-${Date.now().toString(36).toUpperCase()}-${Math.random()
      .toString(36)
      .slice(2, 6)
      .toUpperCase()}`;
    const trackingNumber = 'PENDING';
    const vendorIds = Array.from(new Set(cartItems.map((i) => i.product.vendorId)));

    const batch = writeBatch(db);

    const orderRef = doc(db, 'orders', orderId);
    batch.set(orderRef, {
      buyerId: firebaseUser.uid,
      buyerEmail: firebaseUser.email || 'buyer@gmail.com',
      recipientName: recipientName.trim().slice(0, 100),
      shippingCountry: destinationCountry,
      shippingCity: shippingCity.trim().slice(0, 80),
      shippingAddress: shippingAddress.trim().slice(0, 240),
      shippingPostalCode: shippingPostalCode.trim().slice(0, 24),
      items: cartItems.map((i) => ({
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
      status: 'order_placed',
      createdAt: serverTimestamp(),
      updatedAt: serverTimestamp(),
    });

    for (const item of cartItems) {
      if (!item.product.persistedInFirestore) continue;
      if (item.variation && item.variation.stock > 0) {
        const nextVarStock = Math.max(0, item.variation.stock - item.quantity);
        if (nextVarStock < item.variation.stock) {
          batch.update(doc(db, 'products', item.product.id, 'variations', item.variation.id), {
            stock: nextVarStock,
            updatedAt: serverTimestamp(),
          });
        }
      } else if (!item.variation && item.product.stock > 0) {
        const nextStock = Math.max(0, item.product.stock - item.quantity);
        if (nextStock < item.product.stock) {
          batch.update(doc(db, 'products', item.product.id), {
            stock: nextStock,
            updatedAt: serverTimestamp(),
          });
        }
      }
    }

    try {
      await batch.commit();
      setConfirmedOrder({
        orderId,
        trackingNumber,
        totalUsdCents,
        carrier: shippingInfo.carrier,
      });
      onClearCart();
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
    <div
      className="fixed inset-0 z-50 bg-black/70 backdrop-blur-sm flex justify-end"
      role="dialog"
      aria-modal="true"
      aria-label="Shopping Bag and Checkout"
    >
      <div className="bg-[#0B1020] w-full max-w-lg h-[100dvh] flex flex-col border-l border-white/10 shadow-2xl">
        {/* Header */}
        <div className="px-5 sm:px-6 py-4 sm:py-5 border-b border-white/10 bg-[#121933] flex items-center justify-between">
          <div>
            <h2 className="text-xl font-semibold text-[#F5F3EE]">
              {step === 'bag'
                ? 'Shopping Bag'
                : step === 'checkout'
                  ? 'Global Checkout'
                  : step === 'saved'
                    ? 'Order Stored for Later'
                    : 'Order Confirmed'}
            </h2>
            <p className="text-xs text-[#B8B5AE] mt-0.5">
              Settlement currency: {currency} · Shipping to {destinationCountry}
            </p>
          </div>
          <button
            type="button"
            onClick={() => {
              setStep('bag');
              onClose();
            }}
            className="p-2 min-h-[44px] min-w-[44px] flex items-center justify-center text-[#B8B5AE] hover:text-[#F5F3EE] rounded-lg hover:bg-white/5 cursor-pointer"
            aria-label="Close drawer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto px-6 py-6">
          {step === 'saved' && savedOrderSummary ? (
            <div className="space-y-6">
              <div className="p-6 bg-[#121933] border border-white/10 rounded-2xl space-y-4">
                <div className="flex items-center gap-3 text-[#86EFAC]">
                  <BookmarkPlus className="w-6 h-6" />
                  <span className="text-sm font-semibold">Saved to Your Order Vault</span>
                </div>
                <div>
                  <h3 className="text-xl font-semibold text-[#F5F3EE]">
                    {savedOrderSummary.savedOrderId}
                  </h3>
                  <p className="mt-1.5 text-sm text-[#D8D4CC]">
                    Stored in{' '}
                    <span className="font-semibold text-[#86EFAC]">
                      {savedOrderSummary.storageLocation}
                    </span>{' '}
                    ({savedOrderSummary.itemCount}{' '}
                    {savedOrderSummary.itemCount === 1 ? 'item' : 'items'}). Stock is not deducted
                    until you choose to place the order.
                  </p>
                </div>
                <div className="pt-4 border-t border-white/10 flex items-center justify-between text-sm">
                  <span className="text-[#B8B5AE]">Estimated Total</span>
                  <span className="font-mono-data font-semibold text-[#F5F3EE]">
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
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all cursor-pointer"
                >
                  Open Saved Orders ({savedOrderSummary.storageLocation})
                </button>
              )}
            </div>
          ) : step === 'confirmed' && confirmedOrder ? (
            <div className="space-y-6">
              <div className="p-6 bg-[#121933] border border-white/10 rounded-2xl">
                <div className="flex items-center gap-3 text-[#86EFAC]">
                  <CheckCircle2 className="w-6 h-6" />
                  <span className="text-sm font-semibold">
                    Payment Verified · Tracking Issued in 2–3 Days
                  </span>
                </div>
                <h3 className="mt-4 text-2xl font-semibold text-[#F5F3EE]">
                  Order #{confirmedOrder.orderId}
                </h3>
                <p className="mt-2 text-sm text-[#D8D4CC] leading-relaxed">
                  Your order is confirmed via {confirmedOrder.carrier} (Delivery in {shippingInfo.etaLabel}). The store owner will prepare your parcel and send your courier tracking number within{' '}
                  <span className="font-semibold text-[#F5F3EE]">2–3 business days</span>.
                </p>

                <div className="mt-5 pt-4 border-t border-white/10 flex items-center justify-between text-sm">
                  <span className="text-[#B8B5AE]">Total Charged</span>
                  <span className="font-mono-data font-semibold text-[#F5F3EE]">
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
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all cursor-pointer"
                >
                  View Order Status (Tracking Pending)
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setStep('bag');
                    onClose();
                  }}
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all cursor-pointer"
                >
                  Continue Shopping
                </button>
              )}
            </div>
          ) : step === 'bag' ? (
            cartItems.length === 0 ? (
              <div className="py-16 text-center">
                <p className="text-base font-medium text-[#F5F3EE]">Your bag is currently empty.</p>
                <p className="mt-1 text-sm text-[#B8B5AE]">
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
                      className="flex gap-4 pb-5 border-b border-white/10 last:border-b-0"
                    >
                      <div className="w-24 h-20 bg-[#121933] border border-white/10 rounded-xl shrink-0 overflow-hidden">
                        <ProductVisual
                          imageUrl={variation?.imageUrl || product.imageUrl}
                          visualVariant={product.visualVariant}
                          title={variation ? `${product.title} - ${variation.label}` : product.title}
                          category={product.category}
                        />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-semibold text-[#F5F3EE] truncate">
                            {product.title}
                          </h3>
                          <button
                            type="button"
                            onClick={() => onRemoveItem(cartKey)}
                            className="text-[#B8B5AE] hover:text-[#86EFAC] p-1 cursor-pointer"
                            aria-label={`Remove ${product.title}`}
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                        {variation && (
                          <p className="text-xs font-medium text-[#86EFAC]">
                            Option: {variation.label}
                          </p>
                        )}
                        <p className="text-xs text-[#B8B5AE]">
                          {product.vendorName} · Ships from {product.originCountry}
                        </p>
                        <div className="mt-3 flex items-center justify-between">
                          <div className="flex items-center border border-white/15 bg-[#121933] rounded-xl overflow-hidden">
                            <button
                              type="button"
                              onClick={() => onUpdateQty(cartKey, quantity - 1)}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-[#F5F3EE] hover:bg-white/5 cursor-pointer"
                              aria-label="Decrease quantity"
                            >
                              <Minus className="w-3.5 h-3.5" />
                            </button>
                            <span className="w-8 text-center text-xs font-medium tabular-nums text-[#F5F3EE]">
                              {quantity}
                            </span>
                            <button
                              type="button"
                              onClick={() => onUpdateQty(cartKey, quantity + 1)}
                              className="min-h-[40px] min-w-[40px] flex items-center justify-center text-[#F5F3EE] hover:bg-white/5 cursor-pointer"
                              aria-label="Increase quantity"
                            >
                              <Plus className="w-3.5 h-3.5" />
                            </button>
                          </div>
                          <span className="text-sm font-mono-data font-medium text-[#F5F3EE]">
                            {formatMoneyFromUsdCents(unitPrice * quantity, currency)}
                          </span>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {isAdmin && (
                  <div className="pt-4 border-t border-white/10 space-y-2.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-medium text-[#F5F3EE] flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#86EFAC]" />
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
                              ? 'border-[#6EE7B7] bg-[#6EE7B7]/15 text-[#86EFAC] font-medium'
                              : 'border-white/15 bg-[#121933] text-[#B8B5AE] hover:text-[#F5F3EE]'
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
                      className="w-full px-3 py-2 text-xs text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#121933] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                    />
                    {checkoutError && (
                      <p className="text-xs text-[#BBF7D0]">{checkoutError}</p>
                    )}
                  </div>
                )}
              </div>
            )
          ) : (
            <form id="checkout-form" onSubmit={handlePlaceOrder} className="space-y-6">
              {!firebaseUser && (
                <div className="p-4 bg-[#121933] border border-white/10 rounded-2xl">
                  <p className="text-sm font-semibold text-[#F5F3EE]">
                    Sign in with Gmail to complete your order
                  </p>
                  <p className="mt-1 text-xs text-[#B8B5AE]">
                    Your receipt, saved payment cards, and global shipment tracking stay linked to your Google account.
                  </p>
                  {authError && (
                    <p className="mt-3 text-xs text-[#BBF7D0] bg-[#14532D]/40 px-3 py-2 border border-[#6EE7B7]/40 rounded-xl">
                      {authError}
                    </p>
                  )}
                  <button
                    type="button"
                    disabled={authBusy}
                    onClick={() => void signInWithGoogle()}
                    className="mt-3 w-full py-2.5 px-4 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] disabled:opacity-60 cursor-pointer"
                  >
                    {authBusy ? 'Signing in...' : 'Continue with Google / Gmail'}
                  </button>
                </div>
              )}

              {/* Global Shipping Destination */}
              <div className="space-y-3">
                <h3 className="text-sm font-semibold text-[#F5F3EE]">1. Global Shipping Address</h3>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#B8B5AE] mb-1">Destination Country</label>
                    <select
                      value={destinationCountry}
                      onChange={(e) => onChangeDestination(e.target.value)}
                      className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] bg-[#121933] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                    >
                      {GLOBAL_DESTINATIONS.map((dest) => (
                        <option key={dest.name} value={dest.name} className="bg-[#121933] text-[#F5F3EE]">
                          {dest.name}
                        </option>
                      ))}
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-[#B8B5AE] mb-1">Recipient Full Name</label>
                    <input
                      type="text"
                      required
                      value={recipientName}
                      onChange={(e) => setRecipientName(e.target.value)}
                      placeholder="Full name"
                      className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#121933] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                    />
                  </div>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs text-[#B8B5AE] mb-1">City / Province</label>
                    <input
                      type="text"
                      required
                      value={shippingCity}
                      onChange={(e) => setShippingCity(e.target.value)}
                      placeholder="e.g. London, Tokyo, Lahore"
                      className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#121933] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-[#B8B5AE] mb-1">Postal / ZIP Code</label>
                    <input
                      type="text"
                      required
                      value={shippingPostalCode}
                      onChange={(e) => setShippingPostalCode(e.target.value)}
                      placeholder="Postal code"
                      className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#121933] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                    />
                  </div>
                </div>
                <div>
                  <label className="block text-xs text-[#B8B5AE] mb-1">Street Address</label>
                  <input
                    type="text"
                    required
                    value={shippingAddress}
                    onChange={(e) => setShippingAddress(e.target.value)}
                    placeholder="Street, apartment, or suite number"
                    className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#121933] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                  />
                </div>
              </div>

              {/* Secure Payment Gateway */}
              <div className="space-y-3 pt-4 border-t border-white/10">
                <div className="flex items-center justify-between">
                  <h3 className="text-sm font-semibold text-[#F5F3EE]">2. Secure Payment Gateway</h3>
                  <span className="inline-flex items-center gap-1 text-xs text-[#B8B5AE]">
                    <Lock className="w-3.5 h-3.5 text-[#86EFAC]" />
                    Tokenized TLS
                  </span>
                </div>

                <div className="grid grid-cols-4 gap-1.5 bg-[#121933] p-1 border border-white/10 rounded-xl">
                  {(['Card', 'GooglePay', 'ApplePay', 'BankWire'] as PaymentGateway[]).map((gw) => (
                    <button
                      key={gw}
                      type="button"
                      onClick={() => setGateway(gw)}
                      className={`py-2 px-2 text-xs font-medium rounded-lg transition-colors whitespace-nowrap cursor-pointer ${
                        gateway === gw
                          ? 'bg-[#6EE7B7] text-[#0B1020] font-semibold'
                          : 'text-[#B8B5AE] hover:text-[#F5F3EE]'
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
                  <div className="space-y-3 bg-[#121933] p-4 border border-white/10 rounded-2xl">
                    {savedCards.length > 0 && (
                      <div className="space-y-2">
                        <p className="text-xs font-medium text-[#B8B5AE]">Saved Payment Cards</p>
                        {savedCards.map((card) => (
                          <label
                            key={card.id}
                            className={`flex items-center justify-between p-2.5 border rounded-xl cursor-pointer text-sm ${
                              selectedCardId === card.id
                                ? 'border-[#6EE7B7] bg-[#6EE7B7]/10'
                                : 'border-white/10 bg-[#0B1020]'
                            }`}
                          >
                            <span className="flex items-center gap-2.5">
                              <input
                                type="radio"
                                name="savedCard"
                                checked={selectedCardId === card.id}
                                onChange={() => setSelectedCardId(card.id)}
                              />
                              <CreditCard className="w-4 h-4 text-[#86EFAC]" />
                              <span className="font-medium text-[#F5F3EE]">{card.brand}</span>
                              <span className="font-mono-data text-xs text-[#B8B5AE]">
                                •••• {card.last4}
                              </span>
                            </span>
                            <span className="text-xs text-[#B8B5AE] tabular-nums">
                              {String(card.expMonth).padStart(2, '0')}/{card.expYear}
                            </span>
                          </label>
                        ))}
                        <label
                          className={`flex items-center gap-2.5 p-2.5 border rounded-xl cursor-pointer text-sm ${
                            selectedCardId === 'new'
                              ? 'border-[#6EE7B7] bg-[#6EE7B7]/10'
                              : 'border-white/10 bg-[#0B1020]'
                          }`}
                        >
                          <input
                            type="radio"
                            name="savedCard"
                            checked={selectedCardId === 'new'}
                            onChange={() => setSelectedCardId('new')}
                          />
                          <span className="font-medium text-[#F5F3EE]">Add a new payment card</span>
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
                          <label className="block text-xs text-[#B8B5AE] mb-1.5">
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
                                    ? 'border-[#6EE7B7] bg-[#1A2444] ring-2 ring-[#6EE7B7]/35'
                                    : 'border-white/15 bg-[#0B1020] hover:border-[#6EE7B7]/50'
                                }`}
                              >
                                <CardBrandLogo brand={net.brand} size="md" />
                              </button>
                            ))}
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs text-[#B8B5AE] mb-1">
                            Cardholder Name
                          </label>
                          <input
                            type="text"
                            value={cardholderName}
                            onChange={(e) => setCardholderName(e.target.value)}
                            placeholder={recipientName || 'Name on card'}
                            className="w-full px-3 py-2 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                          />
                        </div>
                        <div>
                          <div className="flex items-center justify-between mb-1">
                            <label className="text-xs text-[#B8B5AE]">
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
                            className="w-full px-3 py-2 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
                          />
                        </div>
                        <div className="grid grid-cols-3 gap-3">
                          <div>
                            <label className="block text-xs text-[#B8B5AE] mb-1">Exp Month</label>
                            <input
                              type="number"
                              min={1}
                              max={12}
                              value={expMonth}
                              onChange={(e) => setExpMonth(e.target.value)}
                              className="w-full px-3 py-2 text-sm font-mono-data text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#B8B5AE] mb-1">Exp Year</label>
                            <input
                              type="number"
                              min={2025}
                              max={2050}
                              value={expYear}
                              onChange={(e) => setExpYear(e.target.value)}
                              className="w-full px-3 py-2 text-sm font-mono-data text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl"
                            />
                          </div>
                          <div>
                            <label className="block text-xs text-[#B8B5AE] mb-1">CVC</label>
                            <input
                              type="password"
                              inputMode="numeric"
                              maxLength={4}
                              value={cvc}
                              onChange={(e) => setCvc(e.target.value.replace(/\D/g, ''))}
                              placeholder="123"
                              className="w-full px-3 py-2 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl"
                            />
                          </div>
                        </div>
                        <label className="flex items-center gap-2 text-xs text-[#D8D4CC] cursor-pointer">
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
                  <div className="p-4 bg-[#121933] border border-white/10 rounded-2xl text-xs text-[#D8D4CC]">
                    <p className="font-medium text-[#F5F3EE]">
                      {gateway === 'GooglePay'
                        ? 'Google Pay Express Settlement'
                        : gateway === 'ApplePay'
                          ? 'Apple Pay Express Settlement'
                          : 'SWIFT International Bank Wire'}
                    </p>
                    <p className="mt-1 text-[#B8B5AE]">
                      {gateway === 'BankWire'
                        ? 'Sandbox wire settlement reference will be generated on your order receipt.'
                        : 'Sandbox multi-currency gateway authorization with zero foreign-transaction markup.'}
                    </p>
                  </div>
                )}
                <p className="text-[11px] text-[#B8B5AE]">
                  Checkout runs in sandbox gateway mode: orders, tokenized card last-4 details, and tracking records are saved without moving real bank funds.
                </p>
              </div>

              {checkoutError && (
                <p className="text-xs text-[#BBF7D0] bg-[#14532D]/40 px-3 py-2.5 border border-[#6EE7B7]/40 rounded-xl">
                  {checkoutError}
                </p>
              )}
            </form>
          )}
        </div>

        {/* Footer Summary */}
        {step !== 'confirmed' && step !== 'saved' && cartItems.length > 0 && (
          <div className="px-5 sm:px-6 pt-5 pb-[calc(1.25rem+env(safe-area-inset-bottom))] border-t border-white/10 bg-[#121933] space-y-3">
            <div className="flex items-center justify-between text-xs text-[#B8B5AE]">
              <span>Subtotal ({cartItems.reduce((a, b) => a + b.quantity, 0)} items)</span>
              <span className="font-mono-data text-[#F5F3EE]">
                {formatMoneyFromUsdCents(subtotalUsdCents, currency)}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs text-[#B8B5AE]">
              <span>
                Global Express ({destinationCountry} · {shippingInfo.etaLabel})
              </span>
              <span className="font-mono-data text-[#F5F3EE]">
                {shippingInfo.freeShippingApplied
                  ? 'Complimentary'
                  : formatMoneyFromUsdCents(shippingInfo.shippingUsdCents, currency)}
              </span>
            </div>
            <div className="pt-2 border-t border-white/10 flex items-center justify-between text-base font-semibold text-[#F5F3EE]">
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
                  className="w-full py-3.5 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] transition-all cursor-pointer"
                >
                  Proceed to Global Checkout
                </button>
                {isAdmin && (
                  <button
                    type="button"
                    disabled={savingOrder}
                    onClick={() => void handleSaveOrderToLocation()}
                    className="w-full py-3 px-4 min-h-[44px] bg-[#0B1020] border border-white/15 hover:border-[#6EE7B7] text-[#F5F3EE] text-xs font-semibold rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <BookmarkPlus className="w-4 h-4 text-[#86EFAC]" />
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
                    onClick={() => setStep('bag')}
                    className="px-4 py-3 min-h-[48px] border border-white/15 bg-[#0B1020] text-sm font-medium text-[#F5F3EE] rounded-xl hover:border-[#6EE7B7]/50 cursor-pointer"
                  >
                    Back
                  </button>
                  <button
                    type="submit"
                    form="checkout-form"
                    disabled={placingOrder || savingOrder}
                    className="flex-1 py-3 px-5 min-h-[48px] bg-[#6EE7B7] text-[#0B1020] text-sm font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-50 inline-flex items-center justify-center gap-2 transition-all cursor-pointer"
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
                    className="w-full py-2.5 px-4 min-h-[42px] bg-[#0B1020] border border-white/15 hover:border-[#6EE7B7] text-[#F5F3EE] text-xs font-medium rounded-xl inline-flex items-center justify-center gap-2 disabled:opacity-50 transition-colors cursor-pointer"
                  >
                    <BookmarkPlus className="w-3.5 h-3.5 text-[#86EFAC]" />
                    <span>
                      {savingOrder
                        ? 'Storing Order...'
                        : `Store Order in "${storageLocation.trim() || 'Main Hold'}" Instead`}
                    </span>
                  </button>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
