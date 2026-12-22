export interface CountryCallingCode {
  iso: string;
  name: string;
  dialCode: string;
  sample: string;
}

export const COUNTRY_CALLING_CODES: CountryCallingCode[] = [
  { iso: 'US', name: 'United States', dialCode: '+1', sample: '415 555 0198' },
  { iso: 'CA', name: 'Canada', dialCode: '+1', sample: '416 555 0142' },
  { iso: 'GB', name: 'United Kingdom', dialCode: '+44', sample: '7700 900077' },
  { iso: 'PK', name: 'Pakistan', dialCode: '+92', sample: '300 1234567' },
  { iso: 'AE', name: 'United Arab Emirates', dialCode: '+971', sample: '50 123 4567' },
  { iso: 'SA', name: 'Saudi Arabia', dialCode: '+966', sample: '50 123 4567' },
  { iso: 'IN', name: 'India', dialCode: '+91', sample: '98765 43210' },
  { iso: 'DE', name: 'Germany', dialCode: '+49', sample: '151 23456789' },
  { iso: 'FR', name: 'France', dialCode: '+33', sample: '6 12 34 56 78' },
  { iso: 'CH', name: 'Switzerland', dialCode: '+41', sample: '79 123 45 67' },
  { iso: 'JP', name: 'Japan', dialCode: '+81', sample: '90 1234 5678' },
  { iso: 'SG', name: 'Singapore', dialCode: '+65', sample: '8123 4567' },
  { iso: 'AU', name: 'Australia', dialCode: '+61', sample: '412 345 678' },
  { iso: 'AF', name: 'Afghanistan', dialCode: '+93', sample: '70 123 4567' },
  { iso: 'AR', name: 'Argentina', dialCode: '+54', sample: '11 2345 6789' },
  { iso: 'AT', name: 'Austria', dialCode: '+43', sample: '664 1234567' },
  { iso: 'BH', name: 'Bahrain', dialCode: '+973', sample: '3600 1234' },
  { iso: 'BD', name: 'Bangladesh', dialCode: '+880', sample: '1711 123456' },
  { iso: 'BE', name: 'Belgium', dialCode: '+32', sample: '470 12 34 56' },
  { iso: 'BR', name: 'Brazil', dialCode: '+55', sample: '11 91234 5678' },
  { iso: 'CN', name: 'China', dialCode: '+86', sample: '138 0013 8000' },
  { iso: 'CO', name: 'Colombia', dialCode: '+57', sample: '300 1234567' },
  { iso: 'DK', name: 'Denmark', dialCode: '+45', sample: '20 12 34 56' },
  { iso: 'EG', name: 'Egypt', dialCode: '+20', sample: '10 1234 5678' },
  { iso: 'FI', name: 'Finland', dialCode: '+358', sample: '40 1234567' },
  { iso: 'GR', name: 'Greece', dialCode: '+30', sample: '691 234 5678' },
  { iso: 'HK', name: 'Hong Kong', dialCode: '+852', sample: '5123 4567' },
  { iso: 'ID', name: 'Indonesia', dialCode: '+62', sample: '812 3456 7890' },
  { iso: 'IR', name: 'Iran', dialCode: '+98', sample: '912 345 6789' },
  { iso: 'IQ', name: 'Iraq', dialCode: '+964', sample: '770 123 4567' },
  { iso: 'IE', name: 'Ireland', dialCode: '+353', sample: '85 123 4567' },
  { iso: 'IT', name: 'Italy', dialCode: '+39', sample: '312 345 6789' },
  { iso: 'JO', name: 'Jordan', dialCode: '+962', sample: '79 123 4567' },
  { iso: 'KE', name: 'Kenya', dialCode: '+254', sample: '712 345678' },
  { iso: 'KR', name: 'South Korea', dialCode: '+82', sample: '10 1234 5678' },
  { iso: 'KW', name: 'Kuwait', dialCode: '+965', sample: '5001 2345' },
  { iso: 'LB', name: 'Lebanon', dialCode: '+961', sample: '71 123 456' },
  { iso: 'MY', name: 'Malaysia', dialCode: '+60', sample: '12 345 6789' },
  { iso: 'MX', name: 'Mexico', dialCode: '+52', sample: '55 1234 5678' },
  { iso: 'MA', name: 'Morocco', dialCode: '+212', sample: '612 345678' },
  { iso: 'NL', name: 'Netherlands', dialCode: '+31', sample: '6 12345678' },
  { iso: 'NZ', name: 'New Zealand', dialCode: '+64', sample: '21 123 4567' },
  { iso: 'NG', name: 'Nigeria', dialCode: '+234', sample: '802 123 4567' },
  { iso: 'NO', name: 'Norway', dialCode: '+47', sample: '412 34 567' },
  { iso: 'OM', name: 'Oman', dialCode: '+968', sample: '9212 3456' },
  { iso: 'PH', name: 'Philippines', dialCode: '+63', sample: '917 123 4567' },
  { iso: 'PL', name: 'Poland', dialCode: '+48', sample: '501 234 567' },
  { iso: 'PT', name: 'Portugal', dialCode: '+351', sample: '912 345 678' },
  { iso: 'QA', name: 'Qatar', dialCode: '+974', sample: '3312 3456' },
  { iso: 'RO', name: 'Romania', dialCode: '+40', sample: '712 345 678' },
  { iso: 'RU', name: 'Russia', dialCode: '+7', sample: '912 345 6789' },
  { iso: 'ZA', name: 'South Africa', dialCode: '+27', sample: '82 123 4567' },
  { iso: 'ES', name: 'Spain', dialCode: '+34', sample: '612 34 56 78' },
  { iso: 'LK', name: 'Sri Lanka', dialCode: '+94', sample: '71 234 5678' },
  { iso: 'SE', name: 'Sweden', dialCode: '+46', sample: '70 123 45 67' },
  { iso: 'TW', name: 'Taiwan', dialCode: '+886', sample: '912 345 678' },
  { iso: 'TH', name: 'Thailand', dialCode: '+66', sample: '81 234 5678' },
  { iso: 'TR', name: 'Turkey', dialCode: '+90', sample: '532 123 4567' },
  { iso: 'UA', name: 'Ukraine', dialCode: '+380', sample: '50 123 4567' },
  { iso: 'VN', name: 'Vietnam', dialCode: '+84', sample: '91 234 56 78' },
];

export function findCountryByIso(iso: string): CountryCallingCode {
  return (
    COUNTRY_CALLING_CODES.find((c) => c.iso === iso) ||
    COUNTRY_CALLING_CODES.find((c) => c.iso === 'PK') ||
    COUNTRY_CALLING_CODES[0]
  );
}

export function findCountryByName(countryName?: string): CountryCallingCode | undefined {
  if (!countryName) return undefined;
  const normalized = countryName.trim().toLowerCase();
  return COUNTRY_CALLING_CODES.find((c) => c.name.toLowerCase() === normalized);
}

export function splitInternationalPhone(fullNumber?: string): {
  iso: string;
  localNumber: string;
} | null {
  if (!fullNumber) return null;
  const trimmed = fullNumber.trim();
  if (!trimmed.startsWith('+')) return null;

  // Match longest dial code first so +971 beats +9 or +1
  const sorted = [...COUNTRY_CALLING_CODES].sort(
    (a, b) => b.dialCode.length - a.dialCode.length
  );
  const compact = trimmed.replace(/\s+/g, '');
  for (const country of sorted) {
    if (compact.startsWith(country.dialCode)) {
      const rest = trimmed
        .slice(country.dialCode.length)
        .replace(/^[\s-]+/, '')
        .trim();
      return { iso: country.iso, localNumber: rest };
    }
  }
  return null;
}

export function buildInternationalPhone(dialCode: string, localInput: string): string {
  const cleanedLocal = localInput
    .trim()
    .replace(/^\+/, '')
    .replace(/[^0-9\s\-()]/g, '')
    .replace(/\s+/g, ' ')
    .trim();

  if (!cleanedLocal) return '';

  // Avoid duplicating dialCode if user pasted it into the local box
  const dialDigits = dialCode.replace(/\D/g, '');
  const localDigits = cleanedLocal.replace(/\D/g, '');
  if (localDigits.startsWith(dialDigits) && localDigits.length >= dialDigits.length + 7) {
    const withoutPrefix = localDigits.slice(dialDigits.length);
    return `${dialCode} ${withoutPrefix}`.trim();
  }

  return `${dialCode} ${cleanedLocal}`.trim();
}
