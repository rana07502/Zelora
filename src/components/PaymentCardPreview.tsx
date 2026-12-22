import type { CardBrand } from '../types/marketplace';
import { cleanCardDigits, formatCardNumberDisplay } from '../lib/cardValidation';
import { CardBrandLogo } from './CardBrandLogo';

interface PaymentCardPreviewProps {
  brand: CardBrand;
  cardNumber: string;
  cardholderName: string;
  expMonth: string;
  expYear: string;
  billingCountry?: string;
}

const SURFACE_BY_BRAND: Record<CardBrand, string> = {
  Visa: 'bg-gradient-to-br from-[#162447] via-[#121933] to-[#1D2F5E] text-[#F5F3EE]',
  Mastercard: 'bg-gradient-to-br from-[#1A1A2E] via-[#121933] to-[#132A24] text-[#F5F3EE]',
  Amex: 'bg-gradient-to-br from-[#17253B] via-[#131E33] to-[#23395B] text-[#F5F3EE]',
  UnionPay: 'bg-gradient-to-br from-[#1A2238] via-[#121933] to-[#142B26] text-[#F5F3EE]',
  Discover: 'bg-gradient-to-br from-[#1E2235] via-[#121933] to-[#162E25] text-[#F5F3EE]',
};

export function PaymentCardPreview({
  brand,
  cardNumber,
  cardholderName,
  expMonth,
  expYear,
  billingCountry,
}: PaymentCardPreviewProps) {
  const digits = cleanCardDigits(cardNumber);
  const displayNumber =
    digits.length > 0
      ? formatCardNumberDisplay(digits)
      : '•••• •••• •••• ••••';

  const paddedMonth = String(expMonth || '08').padStart(2, '0').slice(0, 2);
  const shortYear = String(expYear || '2029').slice(-2);

  return (
    <div
      className={`p-5 rounded-2xl border border-white/15 shadow-lg flex flex-col justify-between min-h-[168px] transition-colors duration-200 ${SURFACE_BY_BRAND[brand]}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-[10px] tracking-[0.16em] uppercase text-[#86EFAC]">
            International Card
          </p>
          <CardBrandLogo brand={brand} size="md" />
        </div>

        {/* Clean EMV chip graphic */}
        <svg
          viewBox="0 0 36 26"
          className="w-8 h-6 text-[#86EFAC]"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          aria-hidden="true"
        >
          <rect x="1" y="1" width="34" height="24" rx="4" />
          <line x1="12" y1="1" x2="12" y2="25" />
          <line x1="24" y1="1" x2="24" y2="25" />
          <line x1="1" y1="9" x2="12" y2="9" />
          <line x1="24" y1="9" x2="35" y2="9" />
          <line x1="1" y1="17" x2="12" y2="17" />
          <line x1="24" y1="17" x2="35" y2="17" />
        </svg>
      </div>

      <p className="mt-5 text-base sm:text-lg font-mono-data tracking-[0.12em] text-[#F5F3EE] truncate">
        {displayNumber}
      </p>

      <div className="mt-5 flex items-end justify-between gap-4 text-xs">
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-[0.12em] text-[#B8B5AE]">Cardholder</p>
          <p className="mt-0.5 font-medium truncate text-[#F5F3EE]">
            {cardholderName.trim() || 'GLOBAL COLLECTOR'}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] uppercase tracking-[0.12em] text-[#B8B5AE]">
            {billingCountry ? billingCountry.slice(0, 14) : 'Valid Thru'}
          </p>
          <p className="mt-0.5 font-mono-data font-medium text-[#F5F3EE]">
            {paddedMonth}/{shortYear}
          </p>
        </div>
      </div>
    </div>
  );
}
