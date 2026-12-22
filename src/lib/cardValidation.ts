import type { CardBrand } from '../types/marketplace';

export const INTERNATIONAL_CARD_NETWORKS: {
  brand: CardBrand;
  label: string;
  regionHint: string;
  samplePrefix: string;
}[] = [
  { brand: 'Visa', label: 'Visa', regionHint: 'Global · 200+ Countries', samplePrefix: '4' },
  { brand: 'Mastercard', label: 'Mastercard', regionHint: 'Global · Multi-Currency', samplePrefix: '5' },
  { brand: 'Amex', label: 'American Express', regionHint: 'International Travel', samplePrefix: '3' },
  { brand: 'UnionPay', label: 'UnionPay', regionHint: 'Asia & Global', samplePrefix: '62' },
];

export function cleanCardDigits(value: string): string {
  return value.replace(/\D/g, '').slice(0, 19);
}

export function formatCardNumberDisplay(value: string): string {
  const digits = cleanCardDigits(value);
  return digits.replace(/(\d{4})(?=\d)/g, '$1 ').trim();
}

export function detectCardBrand(digits: string, fallback: CardBrand = 'Visa'): CardBrand {
  const cleaned = cleanCardDigits(digits);
  if (/^3[47]/.test(cleaned)) return 'Amex';
  if (/^(5[1-5]|2[2-7])/.test(cleaned)) return 'Mastercard';
  if (/^62/.test(cleaned)) return 'UnionPay';
  if (/^6(?:011|5)/.test(cleaned)) return 'Discover';
  if (/^4/.test(cleaned)) return 'Visa';
  return fallback;
}

export function validateExpiry(expMonth: number, expYear: number): boolean {
  if (!Number.isInteger(expMonth) || !Number.isInteger(expYear)) return false;
  if (expMonth < 1 || expMonth > 12) return false;
  const now = new Date();
  const currentYear = now.getFullYear();
  const currentMonth = now.getMonth() + 1;
  if (expYear < currentYear || expYear > 2050) return false;
  if (expYear === currentYear && expMonth < currentMonth) return false;
  return true;
}

export function tokenizeCardInput(params: {
  cardNumber: string;
  preferredBrand?: CardBrand;
  cardholderName: string;
  expMonth: number;
  expYear: number;
  cvc: string;
  billingCountry: string;
}): {
  ok: true;
  brand: CardBrand;
  last4: string;
  tokenRef: string;
  expMonth: number;
  expYear: number;
  cardholderName: string;
  billingCountry: string;
} | { ok: false; error: string } {
  const digits = cleanCardDigits(params.cardNumber);
  if (digits.length < 4 || digits.length > 19) {
    return { ok: false, error: 'Please enter between 4 and 19 digits for your card number.' };
  }

  const brand = params.preferredBrand || detectCardBrand(digits, 'Visa');
  const cleanCvc = params.cvc.replace(/\D/g, '');
  if (cleanCvc.length < 3 || cleanCvc.length > 4) {
    return { ok: false, error: 'Security code (CVC/CVV) must be 3 or 4 digits.' };
  }
  if (!validateExpiry(params.expMonth, params.expYear)) {
    return { ok: false, error: 'Expiration date is invalid or has already passed.' };
  }
  const name = params.cardholderName.trim();
  if (name.length < 2) {
    return { ok: false, error: 'Please enter the cardholder full name.' };
  }

  const last4 = digits.slice(-4).padStart(4, '0');
  const randomPart = Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);
  const tokenRef = `tok_${brand.toLowerCase()}_${randomPart}`;

  return {
    ok: true,
    brand,
    last4,
    tokenRef,
    expMonth: params.expMonth,
    expYear: params.expYear,
    cardholderName: name.slice(0, 100),
    billingCountry: params.billingCountry.trim().slice(0, 80) || 'United States',
  };
}
