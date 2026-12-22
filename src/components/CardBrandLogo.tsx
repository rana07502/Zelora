import { useId } from 'react';
import type { CardBrand } from '../types/marketplace';

interface CardBrandLogoProps {
  brand: CardBrand;
  size?: 'sm' | 'md' | 'lg';
}

export function CardBrandLogo({ brand, size = 'md' }: CardBrandLogoProps) {
  const clipId = useId();
  const dims =
    size === 'sm'
      ? 'h-5 w-8'
      : size === 'lg'
        ? 'h-8 w-14'
        : 'h-7 w-12';

  if (brand === 'Visa') {
    return (
      <svg
        viewBox="0 0 64 40"
        className={dims}
        role="img"
        aria-label="Visa"
      >
        <defs>
          <clipPath id={clipId}>
            <rect width="64" height="40" rx="6" />
          </clipPath>
        </defs>
        <g clipPath={`url(#${clipId})`}>
          <rect width="64" height="40" fill="#FFFFFF" />
          <rect width="64" height="7" fill="#1434CB" />
          <rect y="33" width="64" height="7" fill="#F7B600" />
          <text
            x="32"
            y="26"
            textAnchor="middle"
            fill="#1434CB"
            fontFamily="'Helvetica Neue', Arial, sans-serif"
            fontWeight="900"
            fontStyle="italic"
            fontSize="17"
            letterSpacing="-0.5"
          >
            VISA
          </text>
        </g>
      </svg>
    );
  }

  if (brand === 'Mastercard') {
    return (
      <svg
        viewBox="0 0 64 40"
        className={dims}
        role="img"
        aria-label="Mastercard"
      >
        <rect width="64" height="40" rx="6" fill="#1B1E2E" />
        <circle cx="25" cy="20" r="11" fill="#EB001B" />
        <circle cx="39" cy="20" r="11" fill="#F79E1B" />
        <path
          d="M32 11.45a11 11 0 0 1 0 17.1 11 11 0 0 1 0-17.1Z"
          fill="#FF5F00"
        />
      </svg>
    );
  }

  if (brand === 'Amex') {
    return (
      <svg
        viewBox="0 0 64 40"
        className={dims}
        role="img"
        aria-label="American Express"
      >
        <rect width="64" height="40" rx="6" fill="#006FCF" />
        <rect
          x="3"
          y="3"
          width="58"
          height="34"
          rx="4"
          fill="none"
          stroke="#FFFFFF"
          strokeOpacity="0.4"
          strokeWidth="1.2"
        />
        <text
          x="32"
          y="24.5"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="'Helvetica Neue', Arial, sans-serif"
          fontWeight="900"
          fontStyle="normal"
          fontSize="13.5"
          letterSpacing="0.4"
        >
          AMEX
        </text>
      </svg>
    );
  }

  if (brand === 'UnionPay') {
    return (
      <svg
        viewBox="0 0 64 40"
        className={dims}
        role="img"
        aria-label="UnionPay"
      >
        <rect width="64" height="40" rx="6" fill="#FFFFFF" />
        <path d="M10 31L16.5 9H29L22.5 31H10Z" fill="#E21836" />
        <path d="M22.5 31L29 9H41.5L35 31H22.5Z" fill="#00447C" />
        <path d="M35 31L41.5 9H54L47.5 31H35Z" fill="#007B84" />
        <text
          x="32"
          y="22.5"
          textAnchor="middle"
          fill="#FFFFFF"
          fontFamily="'Helvetica Neue', Arial, sans-serif"
          fontWeight="800"
          fontStyle="italic"
          fontSize="7.2"
          letterSpacing="0.2"
        >
          UnionPay
        </text>
      </svg>
    );
  }

  return (
    <svg
      viewBox="0 0 64 40"
      className={dims}
      role="img"
      aria-label="Discover"
    >
      <rect width="64" height="40" rx="6" fill="#FFFFFF" />
      <circle cx="32" cy="20" r="10" fill="#FF6000" />
    </svg>
  );
}
