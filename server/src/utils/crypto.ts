import crypto from 'node:crypto';

export const SECRET_MASK = '••••••••';

export function safeComparePin(provided: string | undefined, expected: string): boolean {
  if (!expected) return true;
  if (!provided) return false;
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function maskSecret(value: string): string {
  if (!value) return '';
  if (value.length <= 6) return SECRET_MASK;
  return `${SECRET_MASK}${value.slice(-4)}`;
}

export function isMaskedSecret(value: string | undefined): boolean {
  if (!value) return false;
  return value.startsWith(SECRET_MASK);
}
