import { normalizeAmount } from './normalize-amount';

describe('normalizeAmount', () => {
  it.each([
    ['50k', 50000],
    ['50rb', 50000],
    ['1jt', 1000000],
    ['75.000', 75000],
    ['100,000', 100000],
    ['Bayar makan 50k tadi', 50000],
    ['1,5jt', 1500000],
  ])('normalizes %s into %d', (input, expected) => {
    expect(normalizeAmount(input)).toBe(expected);
  });

  it.each(['', 'abc', '50kk', '1.2.3', '1.250jt'])('rejects invalid amount %s', (input) => {
    expect(() => normalizeAmount(input)).toThrow();
  });
});
