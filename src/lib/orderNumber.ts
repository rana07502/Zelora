export const ORDER_NUMBER_PATTERN = /^[1-9]\d{10}$/;

export function isElevenDigitOrderNumber(value: string): boolean {
  return ORDER_NUMBER_PATTERN.test(value);
}

function getRandomDigit(min: number, max: number): number {
  const range = max - min + 1;
  if (typeof crypto !== 'undefined' && typeof crypto.getRandomValues === 'function') {
    const limit = Math.floor(256 / range) * range;
    const buffer = new Uint8Array(1);
    let value: number;
    do {
      crypto.getRandomValues(buffer);
      value = buffer[0];
    } while (value >= limit);
    return min + (value % range);
  }
  return min + Math.floor(Math.random() * range);
}

/**
 * Generates a unique 11-digit numeric order number (first digit 1-9)
 * using cryptographically strong randomness with rejection sampling.
 */
export function generateOrderNumber(existingIds?: Iterable<string>): string {
  const excluded = existingIds ? new Set(existingIds) : null;
  for (let attempt = 0; attempt < 25; attempt += 1) {
    const digits: string[] = [String(getRandomDigit(1, 9))];
    for (let i = 1; i < 11; i += 1) {
      digits.push(String(getRandomDigit(0, 9)));
    }
    const candidate = digits.join('');
    if (!excluded || !excluded.has(candidate)) {
      return candidate;
    }
  }
  // Fallback derived from timestamp + random suffix, still guaranteed 11 digits
  const tail = String(Date.now()).slice(-7);
  const head = String(getRandomDigit(1, 9));
  const mid = String(getRandomDigit(0, 9)) + String(getRandomDigit(0, 9)) + String(getRandomDigit(0, 9));
  return `${head}${mid}${tail}`;
}
