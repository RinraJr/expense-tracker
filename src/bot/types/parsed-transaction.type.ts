export type ParsedTransaction = {
  type: 'transaction' | 'unknown';
  direction: 'INCOME' | 'EXPENSE';
  amount: number;
  currency: string;
  category: string;
  merchant?: string | null;
  note?: string | null;
  occurredAtIso: string;
  confidence: number;
  summary: string;
  followUpQuestion?: string | null;
};
