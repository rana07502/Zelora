import React, { useState } from 'react';
import { addDoc, collection, deleteDoc, doc, serverTimestamp } from 'firebase/firestore';
import { CheckCircle2, CreditCard, Info, Plus, Trash2 } from 'lucide-react';
import {
  cleanCardDigits,
  detectCardBrand,
  formatCardNumberDisplay,
  INTERNATIONAL_CARD_NETWORKS,
} from '../lib/cardValidation';
import { CURRENCY_LIST, formatMoneyFromUsdCents, GLOBAL_DESTINATIONS } from '../lib/currency';
import { db, getUserDocId, handleFirestoreError, OperationType } from '../lib/firebase';
import type { CardBrand, CurrencyCode, OrderRecord } from '../types/marketplace';
import { CardBrandLogo } from './CardBrandLogo';
import { useMarketplaceAuth } from './FirebaseProvider';
import { PaymentCardPreview } from './PaymentCardPreview';

interface PayoutSettingsPanelProps {
  currency: CurrencyCode;
  orders: OrderRecord[];
}

export function PayoutSettingsPanel({ currency, orders }: PayoutSettingsPanelProps) {
  const { firebaseUser, payoutMethods, refreshUserWallet } = useMarketplaceAuth();

  const [selectedBrand, setSelectedBrand] = useState<CardBrand>('Visa');
  const [holderName, setHolderName] = useState('');
  const [cardNumber, setCardNumber] = useState('');
  const [settlementCurrency, setSettlementCurrency] = useState<CurrencyCode>(currency);
  const [billingCountry, setBillingCountry] = useState('Pakistan');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [savedMessage, setSavedMessage] = useState<string | null>(null);

  if (!firebaseUser) return null;

  const activeBrand = detectCardBrand(cardNumber, selectedBrand);
  const defaultPayout = payoutMethods.find((p) => p.isDefault) || payoutMethods[0] || null;

  const totalVolumeUsdCents = orders.reduce(
    (sum, o) => sum + (o.status !== 'cancelled' ? o.totalUsdCents : 0),
    0
  );

  const handleSavePayoutCard = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSavedMessage(null);

    const digits = cleanCardDigits(cardNumber);
    if (digits.length < 4 || digits.length > 19) {
      setError('Enter 4 to 19 digits for your receiving payout card.');
      return;
    }
    const name = (holderName || firebaseUser.displayName || '').trim();
    if (name.length < 2) {
      setError('Please enter the cardholder name.');
      return;
    }

    const last4 = digits.slice(-4).padStart(4, '0');
    const tokenRef = `ptok_${activeBrand.toLowerCase()}_${Math.random()
      .toString(36)
      .slice(2, 10)}`;

    setSaving(true);
    const path = `users/${getUserDocId(firebaseUser)}/payoutMethods`;
    try {
      await addDoc(collection(db, path), {
        ownerId: firebaseUser.uid,
        holderName: name.slice(0, 100),
        brand: activeBrand,
        last4,
        settlementCurrency,
        billingCountry: billingCountry.trim().slice(0, 80),
        tokenRef,
        isDefault: payoutMethods.length === 0,
        createdAt: serverTimestamp(),
      });
      setCardNumber('');
      setHolderName('');
      setSavedMessage(`Receiving payout card (${activeBrand} •••• ${last4}) saved.`);
      await refreshUserWallet();
    } catch (err) {
      handleFirestoreError(err, OperationType.CREATE, path);
    } finally {
      setSaving(false);
    }
  };

  const handleRemovePayout = async (id: string) => {
    const path = `users/${getUserDocId(firebaseUser)}/payoutMethods/${id}`;
    try {
      await deleteDoc(doc(db, path));
      await refreshUserWallet();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="bg-[#FFFDF9] border border-[#DFD3C3] rounded-3xl p-6 md:p-8 space-y-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-[#DFD3C3]">
        <div>
          <p className="text-xs tracking-[0.12em] uppercase text-[#B85312]">
            Merchant Settlement & Receiving Card
          </p>
          <h2 className="mt-1 text-xl font-semibold text-[#231108]">
            Where Customer Payments Settle
          </h2>
        </div>
        <div className="text-left md:text-right">
          <p className="text-xs text-[#624B3B]">Recorded Customer Volume</p>
          <p className="text-lg font-mono-data font-semibold text-[#231108]">
            {formatMoneyFromUsdCents(totalVolumeUsdCents, settlementCurrency)}
          </p>
        </div>
      </div>

      {/* Honest Gateway Clarification */}
      <div className="p-4 bg-[#F5EFE6] border border-[#DFD3C3] rounded-2xl flex items-start gap-3 text-xs text-[#4A3527] leading-relaxed">
        <Info className="w-4 h-4 text-[#B85312] shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-[#231108]">
            Sandbox Checkout vs. Live Bank Settlement
          </p>
          <p className="mt-1 text-[#624B3B]">
            Right now, customer checkouts run in built-in sandbox gateway mode (creating verified orders and shipment records without moving real money). Save your receiving payout card below to track which card your store payouts route to; to receive real money onto your card or bank account, connect a live merchant processor such as Stripe Connect or PayPal Business on a backend server.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Saved Receiving Cards */}
        <div className="lg:col-span-6 space-y-4">
          <h3 className="text-sm font-semibold text-[#231108]">
            Configured Receiving Payout Cards
          </h3>
          {payoutMethods.length === 0 ? (
            <div className="p-5 border border-[#DFD3C3] bg-[#F5EFE6] rounded-2xl text-sm text-[#624B3B]">
              No receiving payout card added yet. Add your card on the right to designate where merchant settlements are routed.
            </div>
          ) : (
            <div className="space-y-3">
              {payoutMethods.map((pm) => (
                <div
                  key={pm.id}
                  className="p-4 border border-[#DFD3C3] bg-[#F5EFE6] rounded-2xl flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <CreditCard className="w-5 h-5 text-[#B85312]" />
                    <div>
                      <p className="text-sm font-semibold text-[#231108]">
                        {pm.brand} <span className="font-mono-data">•••• {pm.last4}</span>
                        {defaultPayout?.id === pm.id ? ' · Primary Payout' : ''}
                      </p>
                      <p className="text-xs text-[#624B3B]">
                        {pm.holderName} · Settles in {pm.settlementCurrency} · {pm.billingCountry}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemovePayout(pm.id)}
                    className="p-2 text-[#624B3B] hover:text-[#A0460E] cursor-pointer"
                    aria-label={`Remove payout card ending in ${pm.last4}`}
                  >
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Add Receiving Card */}
        <form onSubmit={handleSavePayoutCard} className="lg:col-span-6 space-y-4">
          <p className="text-sm font-semibold text-[#231108] flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#B85312]" />
            <span>Add Your Receiving Payout Card</span>
          </p>

          <PaymentCardPreview
            brand={activeBrand}
            cardNumber={cardNumber}
            cardholderName={holderName || firebaseUser.displayName || ''}
            expMonth="12"
            expYear="2030"
            billingCountry={billingCountry}
          />

          <div className="grid grid-cols-4 gap-2">
            {INTERNATIONAL_CARD_NETWORKS.map((net) => (
              <button
                key={net.brand}
                type="button"
                aria-label={net.label}
                title={net.label}
                onClick={() => setSelectedBrand(net.brand)}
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

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Cardholder Full Name</label>
              <input
                type="text"
                required
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder={firebaseUser.displayName || 'Your full name'}
                className="w-full px-3 py-2.5 text-sm text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">
                Receiving Card Number (4–19 digits)
              </label>
              <input
                type="text"
                required
                inputMode="numeric"
                value={formatCardNumberDisplay(cardNumber)}
                onChange={(e) => {
                  const cleaned = cleanCardDigits(e.target.value);
                  setCardNumber(cleaned);
                  setSelectedBrand(detectCardBrand(cleaned, selectedBrand));
                }}
                placeholder="Any card number or last 4 digits"
                className="w-full px-3 py-2.5 text-sm font-mono-data text-[#231108] placeholder:text-[#8E7664] bg-[#F5EFE6] border border-[#D4C5B2] rounded-xl focus:outline-none focus:border-[#B85312]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#624B3B] mb-1">Payout Currency</label>
              <select
                value={settlementCurrency}
                onChange={(e) => setSettlementCurrency(e.target.value as CurrencyCode)}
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
              <label className="block text-xs text-[#624B3B] mb-1">Bank / Card Country</label>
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
          </div>

          {error && <p className="text-xs text-[#196432]">{error}</p>}
          {savedMessage && (
            <p className="text-xs text-[#B85312] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedMessage}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 px-4 min-h-[44px] bg-[#B85312] text-white text-xs font-semibold rounded-xl hover:bg-[#A0460E] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
          >
            {saving ? 'Saving Payout Card...' : 'Save Receiving Payout Card'}
          </button>
        </form>
      </div>
    </div>
  );
}
