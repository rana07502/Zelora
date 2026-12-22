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
import { db, handleFirestoreError, OperationType } from '../lib/firebase';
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
    const path = `users/${firebaseUser.uid}/payoutMethods`;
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
    const path = `users/${firebaseUser.uid}/payoutMethods/${id}`;
    try {
      await deleteDoc(doc(db, path));
      await refreshUserWallet();
    } catch (err) {
      handleFirestoreError(err, OperationType.DELETE, path);
    }
  };

  return (
    <div className="bg-[#121933] border border-white/10 rounded-3xl p-6 md:p-8 space-y-6 shadow-[0_24px_60px_-15px_rgba(0,0,0,0.55)]">
      <div className="flex flex-col md:flex-row md:items-center justify-between gap-4 pb-5 border-b border-white/10">
        <div>
          <p className="text-xs tracking-[0.12em] uppercase text-[#86EFAC]">
            Merchant Settlement & Receiving Card
          </p>
          <h2 className="mt-1 text-xl font-semibold text-[#F5F3EE]">
            Where Customer Payments Settle
          </h2>
        </div>
        <div className="text-left md:text-right">
          <p className="text-xs text-[#B8B5AE]">Recorded Customer Volume</p>
          <p className="text-lg font-mono-data font-semibold text-[#F5F3EE]">
            {formatMoneyFromUsdCents(totalVolumeUsdCents, settlementCurrency)}
          </p>
        </div>
      </div>

      {/* Honest Gateway Clarification */}
      <div className="p-4 bg-[#0B1020] border border-white/10 rounded-2xl flex items-start gap-3 text-xs text-[#D8D4CC] leading-relaxed">
        <Info className="w-4 h-4 text-[#86EFAC] shrink-0 mt-0.5" />
        <div>
          <p className="font-semibold text-[#F5F3EE]">
            Sandbox Checkout vs. Live Bank Settlement
          </p>
          <p className="mt-1 text-[#B8B5AE]">
            Right now, customer checkouts run in built-in sandbox gateway mode (creating verified orders and shipment records without moving real money). Save your receiving payout card below to track which card your store payouts route to; to receive real money onto your card or bank account, connect a live merchant processor such as Stripe Connect or PayPal Business on a backend server.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-8">
        {/* Saved Receiving Cards */}
        <div className="lg:col-span-6 space-y-4">
          <h3 className="text-sm font-semibold text-[#F5F3EE]">
            Configured Receiving Payout Cards
          </h3>
          {payoutMethods.length === 0 ? (
            <div className="p-5 border border-white/10 bg-[#0B1020] rounded-2xl text-sm text-[#B8B5AE]">
              No receiving payout card added yet. Add your card on the right to designate where merchant settlements are routed.
            </div>
          ) : (
            <div className="space-y-3">
              {payoutMethods.map((pm) => (
                <div
                  key={pm.id}
                  className="p-4 border border-white/10 bg-[#0B1020] rounded-2xl flex items-center justify-between gap-3"
                >
                  <div className="flex items-center gap-3">
                    <CreditCard className="w-5 h-5 text-[#86EFAC]" />
                    <div>
                      <p className="text-sm font-semibold text-[#F5F3EE]">
                        {pm.brand} <span className="font-mono-data">•••• {pm.last4}</span>
                        {defaultPayout?.id === pm.id ? ' · Primary Payout' : ''}
                      </p>
                      <p className="text-xs text-[#B8B5AE]">
                        {pm.holderName} · Settles in {pm.settlementCurrency} · {pm.billingCountry}
                      </p>
                    </div>
                  </div>
                  <button
                    type="button"
                    onClick={() => void handleRemovePayout(pm.id)}
                    className="p-2 text-[#B8B5AE] hover:text-[#86EFAC] cursor-pointer"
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
          <p className="text-sm font-semibold text-[#F5F3EE] flex items-center gap-1.5">
            <Plus className="w-4 h-4 text-[#86EFAC]" />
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
                    ? 'border-[#6EE7B7] bg-[#1A2444] ring-2 ring-[#6EE7B7]/35'
                    : 'border-white/15 bg-[#0B1020] hover:border-[#6EE7B7]/50'
                }`}
              >
                <CardBrandLogo brand={net.brand} size="md" />
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#B8B5AE] mb-1">Cardholder Full Name</label>
              <input
                type="text"
                required
                value={holderName}
                onChange={(e) => setHolderName(e.target.value)}
                placeholder={firebaseUser.displayName || 'Your full name'}
                className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
              />
            </div>
            <div>
              <label className="block text-xs text-[#B8B5AE] mb-1">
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
                className="w-full px-3 py-2.5 text-sm font-mono-data text-[#F5F3EE] placeholder:text-[#8E8B84] bg-[#0B1020] border border-white/15 rounded-xl focus:outline-none focus:border-[#6EE7B7]"
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-xs text-[#B8B5AE] mb-1">Payout Currency</label>
              <select
                value={settlementCurrency}
                onChange={(e) => setSettlementCurrency(e.target.value as CurrencyCode)}
                className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl"
              >
                {CURRENCY_LIST.map((c) => (
                  <option key={c.code} value={c.code} className="bg-[#121933] text-[#F5F3EE]">
                    {c.code} ({c.symbol.trim()}) — {c.name}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-xs text-[#B8B5AE] mb-1">Bank / Card Country</label>
              <select
                value={billingCountry}
                onChange={(e) => setBillingCountry(e.target.value)}
                className="w-full px-3 py-2.5 text-sm text-[#F5F3EE] bg-[#0B1020] border border-white/15 rounded-xl"
              >
                {GLOBAL_DESTINATIONS.map((d) => (
                  <option key={d.name} value={d.name} className="bg-[#121933] text-[#F5F3EE]">
                    {d.name}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {error && <p className="text-xs text-[#BBF7D0]">{error}</p>}
          {savedMessage && (
            <p className="text-xs text-[#86EFAC] flex items-center gap-1.5">
              <CheckCircle2 className="w-4 h-4 shrink-0" />
              <span>{savedMessage}</span>
            </p>
          )}

          <button
            type="submit"
            disabled={saving}
            className="w-full py-3 px-4 min-h-[44px] bg-[#6EE7B7] text-[#0B1020] text-xs font-semibold rounded-xl hover:bg-[#93F5CB] active:scale-[0.98] disabled:opacity-50 transition-all cursor-pointer"
          >
            {saving ? 'Saving Payout Card...' : 'Save Receiving Payout Card'}
          </button>
        </form>
      </div>
    </div>
  );
}
