import type { CurrencyCode } from '../types/marketplace';

export interface CurrencyConfig {
  code: CurrencyCode;
  name: string;
  symbol: string;
  rateFromUsd: number;
  decimals: number;
  regionLabel: string;
}

export const CURRENCIES: Record<CurrencyCode, CurrencyConfig> = {
  USD: { code: 'USD', name: 'US Dollar', symbol: '$', rateFromUsd: 1, decimals: 2, regionLabel: 'United States' },
  EUR: { code: 'EUR', name: 'Euro', symbol: '€', rateFromUsd: 0.92, decimals: 2, regionLabel: 'European Union' },
  GBP: { code: 'GBP', name: 'British Pound', symbol: '£', rateFromUsd: 0.79, decimals: 2, regionLabel: 'United Kingdom' },
  JPY: { code: 'JPY', name: 'Japanese Yen', symbol: '¥', rateFromUsd: 152.4, decimals: 0, regionLabel: 'Japan' },
  CAD: { code: 'CAD', name: 'Canadian Dollar', symbol: 'CA$', rateFromUsd: 1.39, decimals: 2, regionLabel: 'Canada' },
  AUD: { code: 'AUD', name: 'Australian Dollar', symbol: 'A$', rateFromUsd: 1.53, decimals: 2, regionLabel: 'Australia' },
  PKR: { code: 'PKR', name: 'Pakistani Rupee', symbol: '₨', rateFromUsd: 278.5, decimals: 0, regionLabel: 'Pakistan' },
  AED: { code: 'AED', name: 'UAE Dirham', symbol: 'AED ', rateFromUsd: 3.67, decimals: 2, regionLabel: 'United Arab Emirates' },
  SGD: { code: 'SGD', name: 'Singapore Dollar', symbol: 'S$', rateFromUsd: 1.34, decimals: 2, regionLabel: 'Singapore' },
  CHF: { code: 'CHF', name: 'Swiss Franc', symbol: 'CHF ', rateFromUsd: 0.88, decimals: 2, regionLabel: 'Switzerland' },
};

export const CURRENCY_LIST: CurrencyConfig[] = Object.values(CURRENCIES);

export function formatMoneyFromUsdCents(usdCents: number, currency: CurrencyCode): string {
  const cfg = CURRENCIES[currency] || CURRENCIES.USD;
  const converted = (usdCents / 100) * cfg.rateFromUsd;
  const formattedNumber = converted.toLocaleString('en-US', {
    minimumFractionDigits: cfg.decimals,
    maximumFractionDigits: cfg.decimals,
  });
  return `${cfg.symbol}${formattedNumber}`;
}

export interface DestinationCountry {
  name: string;
  region: 'North America' | 'Europe' | 'Asia Pacific' | 'Middle East & South Asia' | 'Latin America & Africa';
  baseShippingUsdCents: number;
  perKgUsdCents: number;
  estimatedDaysMin: number;
  estimatedDaysMax: number;
  defaultCarrier: string;
}

export const FLAT_EXPRESS_SHIPPING_USD_CENTS = 300;
export const DELIVERY_MIN_DAYS = 8;
export const DELIVERY_MAX_DAYS = 13;

export const GLOBAL_DESTINATIONS: DestinationCountry[] = [
  { name: 'United States', region: 'North America', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'Canada', region: 'North America', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'United Kingdom', region: 'Europe', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'FedEx International Priority' },
  { name: 'Germany', region: 'Europe', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'France', region: 'Europe', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'Switzerland', region: 'Europe', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'FedEx International Priority' },
  { name: 'Japan', region: 'Asia Pacific', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'Singapore', region: 'Asia Pacific', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'FedEx International Priority' },
  { name: 'Australia', region: 'Asia Pacific', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'United Arab Emirates', region: 'Middle East & South Asia', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'Pakistan', region: 'Middle East & South Asia', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
  { name: 'Brazil', region: 'Latin America & Africa', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'UPS Worldwide Expedited' },
  { name: 'South Africa', region: 'Latin America & Africa', baseShippingUsdCents: 300, perKgUsdCents: 0, estimatedDaysMin: 8, estimatedDaysMax: 13, defaultCarrier: 'DHL Express Worldwide' },
];

export function formatEstimatedDeliveryWindow(
  minDays = DELIVERY_MIN_DAYS,
  maxDays = DELIVERY_MAX_DAYS
): string {
  const minDate = new Date(Date.now() + minDays * 86400000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  const maxDate = new Date(Date.now() + maxDays * 86400000).toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
  });
  return `${minDays}–${maxDays} days (${minDate} – ${maxDate})`.slice(0, 40);
}

export function estimateGlobalShippingUsdCents(
  destinationCountry: string,
  _totalWeightKg: number,
  _subtotalUsdCents: number
): { shippingUsdCents: number; carrier: string; etaLabel: string; freeShippingApplied: boolean } {
  const dest =
    GLOBAL_DESTINATIONS.find((d) => d.name.toLowerCase() === destinationCountry.toLowerCase()) ||
    GLOBAL_DESTINATIONS[0];

  return {
    shippingUsdCents: FLAT_EXPRESS_SHIPPING_USD_CENTS,
    carrier: dest.defaultCarrier,
    etaLabel: `${dest.estimatedDaysMin}–${dest.estimatedDaysMax} days`,
    freeShippingApplied: false,
  };
}
