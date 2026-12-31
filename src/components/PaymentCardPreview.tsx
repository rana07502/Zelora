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
  Visa: 'bg-gradient-to-br from-[#5A2B12] via-[#3A1A09] to-[#281106] text-white',
  Mastercard: 'bg-gradient-to-br from-[#4A2310] via-[#2E1609] to-[#1F3A26] text-white',
  Amex: 'bg-gradient-to-br from-[#643214] via-[#3F1D0A] to-[#2A1306] text-white',
  UnionPay: 'bg-gradient-to-br from-[#3D1E0C] via-[#2E1609] to-[#1D4029] text-white',
  Discover: 'bg-gradient-to-br from-[#6E3616] via-[#4A2310] to-[#2C1407] text-white',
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
      className={`p-5 rounded-xl border border-[#E8C79B]/40 shadow-lg flex flex-col justify-between min-h-[168px] transition-colors duration-200 ${SURFACE_BY_BRAND[brand]}`}
    >
      <div className="flex items-start justify-between gap-4">
        <div className="space-y-1.5">
          <p className="text-[10px] tracking-[0.16em] uppercase text-[#E8C79B]">
            International Card
          </p>
          <CardBrandLogo brand={brand} size="md" />
        </div>

        {/* Clean EMV chip graphic */}
        <svg
          viewBox="0 0 36 26"
          className="w-8 h-6 text-[#E8C79B]"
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

      <p className="mt-5 text-base sm:text-lg font-mono-data tracking-[0.12em] text-white truncate">
        {displayNumber}
      </p>

      <div className="mt-5 flex items-end justify-between gap-4 text-xs">
        <div className="min-w-0">
          <p className="text-[10px] uppercase tracking-[0.12em] text-[#E8C79B]/80">Cardholder</p>
          <p className="mt-0.5 font-medium truncate text-white">
            {cardholderName.trim() || 'GLOBAL COLLECTOR'}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-[10px] uppercase tracking-[0.12em] text-[#E8C79B]/80">
            {billingCountry ? billingCountry.slice(0, 14) : 'Valid Thru'}
          </p>
          <p className="mt-0.5 font-mono-data font-medium text-white">
            {paddedMonth}/{shortYear}
          </p>
        </div>
      </div>
    </div>
  );
}
