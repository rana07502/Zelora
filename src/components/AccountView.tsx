import React, { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp, updateDoc } from 'firebase/firestore';
import { CheckCircle2, CreditCard, LogOut, Mail, Phone, Plus, ShieldCheck, Trash2, User } from 'lucide-react';
import {
  cleanCardDigits,
  detectCardBrand,
  formatCardNumberDisplay,
  INTERNATIONAL_CARD_NETWORKS,
  tokenizeCardInput,
} from '../lib/cardValidation';
import { CURRENCY_LIST, GLOBAL_DESTINATIONS } from '../lib/currency';
import { db, getUserDocId, handleFirestoreError, OperationType } from '../lib/firebase';
import type { CardBrand, CurrencyCode } from '../types/marketplace';
import { CardBrandLogo } from './CardBrandLogo';
import { useMarketplaceAuth } from './FirebaseProvider';
import { PaymentCardPreview } from './PaymentCardPreview';
import { PWAInstallButton } from './PWAInstallButton';

interface AccountViewProps {
  currency: CurrencyCode;
  onChangeCurrency: (c: CurrencyCode) => void;
  destinationCountry: string;
  onChangeDestination: (country: string) => void;
}

export function AccountView({
  currency,
  onChangeCurrency,
  destinationCountry,
  onChangeDestination,
}: AccountViewProps) {
  const {
    firebaseUser,
    userProfile,
    savedCards,
    isPrimaryOwner,
    hasPasscodeAdminGrant,
    isAdmin,
    authBusy,
    authError,
    signInWithGoogle,
    logout,
    refreshUserWallet,
  } = useMarketplaceAuth();

  const [city, setCity] = useState(userProfile?.defaultCity || '');
  const [address, setAddress] = useState(userProfile?.defaultAddress || '');
  const [postalCode, setPostalCode] = useState(userProfile?.defaultPostalCode || '');
  const [profileMessage, setProfileMessage] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);

  // Add payment card state
  const [selectedCardBrand, setSelectedCardBrand] = useState<CardBrand>('Visa');
  const [cardholderName, setCardholderName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [expMonth, setExpMonth] = useState('09');
  const [expYear, setExpYear] = useState('2029');
  const [cvc, setCvc] = useState('');
  const [billingCountry, setBillingCountry] = useState(destinationCountry);
  const [cardError, setCardError] = useState<string | null>(null);
  const [addingCard, setAddingCard] = useState(false);

  const activeBrand = detectCardBrand(cardNumber, selectedCardBrand);

  if (!firebaseUser) {
    return (
      <section className="max-w-3xl mx-auto px-5 sm:px-6 py-16 space-y-6">
        <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-8 md:p-10 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
          <User className="w-7 h-7 text-[#B85312]" />
          <h1 className="mt-4 text-3xl font-semibold text-[#231108]">
            Your Global Account & Payment Wallet
          </h1>
          <p className="mt-2 text-sm text-[#624B3B] leading-relaxed">
            Sign in with your Google / Gmail account to save tokenized payment cards, store your international delivery address, and keep your preferred currency synchronized across devices.
          </p>
          {authError && (
            <p className="mt-4 text-xs text-[#196432] bg-[#ECFDF5] px-3.5 py-2.5 border border-[#B85312]/45 rounded-xl">
              {authError}
            </p>
          )}
          <button
            type="button"
            disabled={authBusy}
            onClick={() => void signInWithGoogle()}
            className="mt-6 px-6 py-3 min-h-[44px] bg-[#B85312] text-white text-sm font-semibold rounded-xl hover:bg-[#A0460E] disabled:opacity-60 active:scale-[0.98] transition-all cursor-pointer"
          >
            {authBusy ? 'Signing in...' : 'Sign in with Google / Gmail'}
          </button>
        </div>
        <PWAInstallButton variant="card" />
      </section>
    );
  }

  const handleSaveAddress = async (e: React.FormEvent) => {
    e.preventDefault();
    setSavingProfile(true);
    setProfileMessage(null);
    const userDocId = getUserDocId(firebaseUser);
    const path = `users/${userDocId}`;
    try {
      await updateDoc(doc(db, 'users', userDocId), {
        preferredCurrency: currency,
        defaultCountry: destinationCountry,
        defaultCity: city.trim().slice(0, 80),
        defaultAddress: address.trim().slice(0, 240),
        defaultPostalCode: postalCode.trim().slice(0, 24),
        updatedAt: serverTimestamp(),
      });
      await refreshUserWallet();
      setProfileMessage('Account preferences and default shipping address updated.');
    } catch (error) {
      handleFirestoreError(error, OperationType.UPDATE, path);
    } finally {
      setSavingProfile(false);
    }
  };

  const handleAddCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setCardError(null);
    const tokenized = tokenizeCardInput({
      cardNumber,
      preferredBrand: activeBrand,
      cardholderName: cardholderName || firebaseUser.displayName || 'Cardholder',
      expMonth: parseInt(expMonth, 10),
      expYear: parseInt(expYear, 10),
      cvc,
      billingCountry,
    });
    if (tokenized.ok === false) {
      setCardError(tokenized.error);
      return;
    }

    setAddingCard(true);
    const path = `users/${getUserDocId(firebaseUser)}/paymentMethods`;
    try {
      await addDoc(collection(db, path), {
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
      setCardNumber('');
      setCvc('');
      setCardholderName('');
      await refreshUserWallet();
    } catch (error) {
      handleFirestoreError(error, OperationType.CREATE, path);
    } finally {
      setAddingCard(false);
    }
  };

  const handleDeleteCard = async (cardId: string) => {
    const path = `users/${getUserDocId(firebaseUser)}/paymentMethods/${cardId}`;
    try {
      await deleteDoc(doc(db, path));
      await refreshUserWallet();
    } catch (error) {
      handleFirestoreError(error, OperationType.DELETE, path);
    }
  };

  return (
    <section className="max-w-6xl mx-auto px-5 sm:px-6 py-12 space-y-10">
      <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-4 pb-8 border-b border-[#DFD3C3]">
        <div>
          <p className="text-xs tracking-[0.14em] uppercase text-[#B85312]">
            Google Account ·{' '}
            {isPrimaryOwner
              ? 'Store Owner'
              : isAdmin && hasPasscodeAdminGrant
                ? 'Administrator (Unlocked)'
                : isAdmin
                  ? 'Administrator'
                  : 'Global Member'}
          </p>
          <h1 className="mt-2 text-3xl md:text-4xl font-semibold text-[#231108]">
            {firebaseUser.displayName || 'Meridian Member'}
          </h1>
          <p className="mt-1 text-sm text-[#624B3B]">{firebaseUser.email}</p>
        </div>

        <button
          type="button"
          onClick={() => void logout()}
          className="inline-flex items-center gap-2 px-4 py-2.5 min-h-[42px] border border-[#D4C5B2] bg-[#FFFDF9] rounded-xl text-xs font-medium text-[#231108] hover:border-[#B85312] whitespace-nowrap shrink-0 cursor-pointer"
        >
          <LogOut className="w-4 h-4" />
          <span>Sign Out</span>
        </button>
      </div>

      <PWAInstallButton variant="card" />

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Saved Payment Cards */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-6 space-y-5 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
            <div className="flex items-center justify-between">
              <h2 className="text-xl font-semibold text-[#231108]">Saved Payment Cards</h2>
              <span className="text-xs text-[#624B3B]">Owner-only encrypted tokens</span>
            </div>

            {savedCards.length === 0 ? (
              <p className="text-sm text-[#624B3B]">
                No cards saved yet. Add a card below or during checkout.
              </p>
            ) : (
              <div className="space-y-3">
                {savedCards.map((card) => (
                  <div
                    key={card.id}
                    className="p-4 border border-[#DFD3C3] bg-[#F5EFE6] rounded-2xl flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3">
                      <CreditCard className="w-5 h-5 text-[#B85312]" />
                      <div>
                        <p className="text-sm font-semibold text-[#231108]">
                          {card.brand} <span className="font-mono-data">•••• {card.last4}</span>
                        </p>
                        <p className="text-xs text-[#624B3B]">
                          {card.cardholderName} · Exp {String(card.expMonth).padStart(2, '0')}/
                          {card.expYear} · {card.billingCountry}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => void handleDeleteCard(card.id)}
                      className="p-2 text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                      aria-label={`Remove card ending in ${card.last4}`}
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            <form onSubmit={handleAddCard} className="pt-5 border-t border-[#DFD3C3] space-y-4">
              <p className="text-sm font-semibold text-[#231108] flex items-center gap-1.5">
                <Plus className="w-4 h-4 text-[#B85312]" />
                <span>Add International Payment Card</span>
              </p>

              <PaymentCardPreview
                brand={activeBrand}
                cardNumber={cardNumber}
                cardholderName={cardholderName || firebaseUser.displayName || ''}
                expMonth={expMonth}
                expYear={expYear}
                billingCountry={billingCountry}
              />

              <div>
                <label className="block text-xs text-[#624B3B] mb-1.5">
                  Card Network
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
                <label className="block text-xs text-[#624B3B] mb-1">Cardholder Name</label>
                <input
                  type="text"
                  required
                  value={cardholderName}
                  onChange={(e) => setCardholderName(e.target.value)}
                  placeholder={firebaseUser.displayName || 'Full name on card'}
                  className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
                />
              </div>
              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-xs text-[#624B3B]">Card Number (Any 4–19 digits)</label>
                  <CardBrandLogo brand={activeBrand} size="sm" />
                </div>
                <input
                  type="text"
                  required
                  inputMode="numeric"
                  value={formatCardNumberDisplay(cardNumber)}
                  onChange={(e) => {
                    const cleaned = cleanCardDigits(e.target.value);
                    setCardNumber(cleaned);
                    setSelectedCardBrand(detectCardBrand(cleaned, selectedCardBrand));
                  }}
                  placeholder="Any card number (e.g. 4242 4242 4242 4242 or 4 digits)"
                  className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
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
                    className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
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
                    className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                  />
                </div>
                <div>
                  <label className="block text-xs text-[#624B3B] mb-1">CVC</label>
                  <input
                    type="password"
                    required
                    maxLength={4}
                    value={cvc}
                    onChange={(e) => setCvc(e.target.value.replace(/\D/g, ''))}
                    placeholder="123"
                    className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                  />
                </div>
              </div>
              <div>
                <label className="block text-xs text-[#624B3B] mb-1">Billing Country</label>
                <select
                  value={billingCountry}
                  onChange={(e) => setBillingCountry(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                >
                  {GLOBAL_DESTINATIONS.map((d) => (
                    <option key={d.name} value={d.name} className="bg-[#FFFDF9] text-[#231108]">
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>

              {cardError && <p className="text-xs text-[#196432]">{cardError}</p>}

              <button
                type="submit"
                disabled={addingCard}
                className="w-full py-3 px-4 min-h-[44px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
              >
                {addingCard ? 'Tokenizing & Saving...' : 'Save Payment Card'}
              </button>
            </form>
          </div>
        </div>

        {/* Shipping & Currency Preferences */}
        <div className="lg:col-span-6 space-y-6">
          <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-6 space-y-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
            <div className="flex items-center justify-between gap-2">
              <h2 className="text-xl font-semibold text-[#231108]">
                Verified Contact & Gmail
              </h2>
              <span className="inline-flex items-center gap-1 text-xs font-medium text-[#B85312]">
                <ShieldCheck className="w-4 h-4" />
                Verified
              </span>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
              <div className="p-3 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl flex items-center gap-2.5">
                <Phone className="w-4 h-4 text-[#B85312] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] text-[#624B3B]">Contact Number</p>
                  <p className="font-mono-data font-medium text-[#231108] truncate">
                    {userProfile?.contactNumber || 'Not set'}
                  </p>
                </div>
              </div>
              <div className="p-3 bg-[#F5EFE6] border border-[#DFD3C3] rounded-xl flex items-center gap-2.5">
                <Mail className="w-4 h-4 text-[#B85312] shrink-0" />
                <div className="min-w-0">
                  <p className="text-[11px] text-[#624B3B]">Verified Gmail</p>
                  <p className="font-medium text-[#231108] truncate">
                    {userProfile?.verifiedEmail || firebaseUser.email}
                  </p>
                </div>
              </div>
            </div>
            <button
              type="button"
              onClick={() => {
                const userDocId = getUserDocId(firebaseUser);
                void updateDoc(doc(db, 'users', userDocId), {
                  gmailVerified: false,
                  updatedAt: serverTimestamp(),
                })
                  .then(() => refreshUserWallet())
                  .catch((err) => handleFirestoreError(err, OperationType.UPDATE, `users/${userDocId}`));
              }}
              className="text-xs text-[#624B3B] hover:text-[#A0460E] underline cursor-pointer"
            >
              Update Contact Number / Re-verify Gmail
            </button>
          </div>

          <form
            onSubmit={handleSaveAddress}
            className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-6 space-y-4 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]"
          >
            <h2 className="text-xl font-semibold text-[#231108]">
              Currency & Delivery Preferences
            </h2>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#624B3B] mb-1">Preferred Currency</label>
                <select
                  value={currency}
                  onChange={(e) => onChangeCurrency(e.target.value as CurrencyCode)}
                  className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                >
                  {CURRENCY_LIST.map((c) => (
                    <option key={c.code} value={c.code} className="bg-[#FFFDF9] text-[#231108]">
                      {c.code} ({c.symbol.trim()}) — {c.name}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-xs text-[#624B3B] mb-1">Default Country</label>
                <select
                  value={destinationCountry}
                  onChange={(e) => onChangeDestination(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm text-[#231108] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                >
                  {GLOBAL_DESTINATIONS.map((d) => (
                    <option key={d.name} value={d.name} className="bg-[#FFFDF9] text-[#231108]">
                      {d.name}
                    </option>
                  ))}
                </select>
              </div>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              <div>
                <label className="block text-xs text-[#624B3B] mb-1">Default City</label>
                <input
                  type="text"
                  value={city}
                  onChange={(e) => setCity(e.target.value)}
                  placeholder="City"
                  className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                />
              </div>
              <div>
                <label className="block text-xs text-[#624B3B] mb-1">Postal Code</label>
                <input
                  type="text"
                  value={postalCode}
                  onChange={(e) => setPostalCode(e.target.value)}
                  placeholder="Postal / ZIP"
                  className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Street Address</label>
              <input
                type="text"
                value={address}
                onChange={(e) => setAddress(e.target.value)}
                placeholder="Street & apartment"
                className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl"
              />
            </div>

            {profileMessage && (
              <p className="text-xs text-[#B85312] flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4" />
                <span>{profileMessage}</span>
              </p>
            )}

            <button
              type="submit"
              disabled={savingProfile}
              className="px-6 py-3 min-h-[44px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] transition-all cursor-pointer"
            >
              {savingProfile ? 'Saving...' : 'Save Preferences'}
            </button>
          </form>
        </div>
      </div>
    </section>
  );
}
