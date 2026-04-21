const SHORTHAND_AMOUNT_REGEX =
  /(?:^|[^A-Za-z0-9])(?<value>\d+(?:[.,]\d+)?)\s*(?<unit>k|rb|ribu|jt|juta)\b/i;
const GROUPED_AMOUNT_REGEX = /(?:^|[^\d])(?<value>\d{1,3}(?:[.,]\d{3})+)(?!\d)/;
const PLAIN_INTEGER_REGEX = /^\d+$/;

export function normalizeAmount(text: string): number {
  const input = text.trim();
  if (!input) {
    throw new Error('Amount text is required');
  }

  const shorthandMatch = input.match(SHORTHAND_AMOUNT_REGEX);
  if (shorthandMatch?.groups) {
    return normalizeShorthandAmount(shorthandMatch.groups.value, shorthandMatch.groups.unit);
  }

  const groupedMatch = input.match(GROUPED_AMOUNT_REGEX);
  if (groupedMatch?.groups) {
    return normalizeGroupedAmount(groupedMatch.groups.value);
  }

  if (PLAIN_INTEGER_REGEX.test(input)) {
    return toSafeInteger(input);
  }

  throw new Error(`Invalid amount value: ${text}`);
}

function normalizeShorthandAmount(rawValue: string, rawUnit: string): number {
  const separatorCount = (rawValue.match(/[.,]/g) ?? []).length;
  if (separatorCount > 1) {
    throw new Error(`Invalid shorthand amount: ${rawValue}${rawUnit}`);
  }

  if (separatorCount === 1) {
    const [, fractionalPart = ''] = rawValue.split(/[.,]/);
    if (fractionalPart.length === 0 || fractionalPart.length > 2) {
      throw new Error(`Invalid shorthand amount: ${rawValue}${rawUnit}`);
    }
  }

  const normalizedUnit = rawUnit.toLowerCase();
  const normalizedNumber = rawValue.replace(',', '.');
  const value = Number(normalizedNumber);

  if (!Number.isFinite(value) || value <= 0) {
    throw new Error(`Invalid shorthand amount: ${rawValue}${rawUnit}`);
  }

  const multiplier =
    normalizedUnit === 'jt' || normalizedUnit === 'juta'
      ? 1_000_000
      : normalizedUnit === 'k' || normalizedUnit === 'rb' || normalizedUnit === 'ribu'
        ? 1_000
        : 0;

  if (!multiplier) {
    throw new Error(`Unsupported amount unit: ${rawUnit}`);
  }

  return toSafeInteger(Math.round(value * multiplier));
}

function normalizeGroupedAmount(rawValue: string): number {
  const separators = rawValue.match(/[.,]/g) ?? [];
  if (separators.length === 0) {
    throw new Error(`Invalid grouped amount: ${rawValue}`);
  }

  const firstSeparator = separators[0];
  if (separators.some((separator) => separator !== firstSeparator)) {
    throw new Error(`Invalid grouped amount: ${rawValue}`);
  }

  return toSafeInteger(rawValue.replace(/[.,]/g, ''));
}

function toSafeInteger(value: string | number): number {
  const amount = typeof value === 'number' ? value : Number(value);

  if (!Number.isSafeInteger(amount) || amount <= 0) {
    throw new Error(`Invalid integer amount: ${value}`);
  }

  return amount;
}
