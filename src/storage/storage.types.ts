export type TransactionDirection = 'INCOME' | 'EXPENSE';
export type MessageDirection = 'INBOUND' | 'OUTBOUND';
export type ProcessingState = 'RECEIVED' | 'PARSED' | 'FAILED';
export type StorageMetadata = Record<string, unknown>;

export type UserRecord = {
  id: string;
  phoneNumber: string;
  displayName: string | null;
  preferredCurrency: string;
  timezone: string;
  createdAt: string;
  updatedAt: string;
};

export type TransactionRecord = {
  id: string;
  userId: string;
  sourceMessageSid: string;
  direction: TransactionDirection;
  amount: number;
  currency: string;
  category: string;
  merchant: string | null;
  note: string | null;
  occurredAt: string;
  sourceMessage: string;
  confidence: number;
  createdAt: string;
  updatedAt: string;
};

export type MessageLogRecord = {
  id: string;
  userId: string | null;
  messageId: string;
  direction: MessageDirection;
  fromNumber: string;
  toNumber: string;
  body: string;
  rawPayload: StorageMetadata;
  processingState: ProcessingState;
  createdAt: string;
  updatedAt: string;
};

export type StoreData = {
  users: UserRecord[];
  transactions: TransactionRecord[];
  messages: MessageLogRecord[];
};
