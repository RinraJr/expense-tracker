import { Injectable, Logger } from '@nestjs/common';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import {
  MessageLogRecord,
  ProcessingState,
  StoreData,
  TransactionRecord,
  UserRecord,
} from './storage.types';

type UserInput = {
  phoneNumber: string;
  displayName?: string | null;
  preferredCurrency?: string;
  timezone?: string;
};

type TransactionInput = Omit<TransactionRecord, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
};

type MessageLogInput = Omit<MessageLogRecord, 'id' | 'createdAt' | 'updatedAt'> & {
  id?: string;
};

@Injectable()
export class FileStorageService {
  private readonly logger = new Logger(FileStorageService.name);
  private readonly storePath = join(process.cwd(), 'data', 'store.json');
  private operationQueue: Promise<unknown> = Promise.resolve();

  async getUserByPhone(phone: string) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      return store.users.find((user) => user.phoneNumber === phone) ?? null;
    });
  }

  async createOrUpdateUser(input: UserInput) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      const now = new Date().toISOString();
      const existingUser = store.users.find((user) => user.phoneNumber === input.phoneNumber);

      if (existingUser) {
        existingUser.displayName = input.displayName ?? existingUser.displayName;
        existingUser.preferredCurrency = input.preferredCurrency ?? existingUser.preferredCurrency;
        existingUser.timezone = input.timezone ?? existingUser.timezone;
        existingUser.updatedAt = now;
        await this.writeStore(store);
        return existingUser;
      }

      const newUser: UserRecord = {
        id: this.generateId(),
        phoneNumber: input.phoneNumber,
        displayName: input.displayName ?? null,
        preferredCurrency: input.preferredCurrency ?? 'IDR',
        timezone: input.timezone ?? 'Asia/Jakarta',
        createdAt: now,
        updatedAt: now,
      };

      store.users.push(newUser);
      await this.writeStore(store);
      return newUser;
    });
  }

  async saveTransaction(input: TransactionInput) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      const now = new Date().toISOString();
      const existingTransaction = store.transactions.find(
        (transaction) => transaction.sourceMessageSid === input.sourceMessageSid,
      );

      if (existingTransaction) {
        existingTransaction.direction = input.direction;
        existingTransaction.amount = input.amount;
        existingTransaction.currency = input.currency;
        existingTransaction.category = input.category;
        existingTransaction.merchant = input.merchant;
        existingTransaction.note = input.note;
        existingTransaction.occurredAt = input.occurredAt;
        existingTransaction.sourceMessage = input.sourceMessage;
        existingTransaction.confidence = input.confidence;
        existingTransaction.updatedAt = now;
        await this.writeStore(store);
        return existingTransaction;
      }

      const transaction: TransactionRecord = {
        ...input,
        id: input.id ?? this.generateId(),
        createdAt: now,
        updatedAt: now,
      };

      store.transactions.push(transaction);
      await this.writeStore(store);
      return transaction;
    });
  }

  async getTransactionBySourceMessageSid(messageSid: string) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      return (
        store.transactions.find((transaction) => transaction.sourceMessageSid === messageSid) ?? null
      );
    });
  }

  async getTransactionsByUser(userId: string) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      return store.transactions.filter((transaction) => transaction.userId === userId);
    });
  }

  async saveMessageLog(input: MessageLogInput) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      const now = new Date().toISOString();
      const existingLog = store.messages.find(
        (message) =>
          message.messageId === input.messageId ||
          (input.id ? message.id === input.id : false),
      );

      if (existingLog) {
        existingLog.userId = input.userId;
        existingLog.direction = input.direction;
        existingLog.fromNumber = input.fromNumber;
        existingLog.toNumber = input.toNumber;
        existingLog.body = input.body;
        existingLog.rawPayload = input.rawPayload;
        existingLog.processingState = input.processingState;
        existingLog.updatedAt = now;
        await this.writeStore(store);
        return existingLog;
      }

      const message: MessageLogRecord = {
        ...input,
        id: input.id ?? this.generateId(),
        createdAt: now,
        updatedAt: now,
      };

      store.messages.push(message);
      await this.writeStore(store);
      return message;
    });
  }

  async getMessageLogBySid(messageSid: string) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      return store.messages.find((message) => message.messageId === messageSid) ?? null;
    });
  }

  async updateMessageProcessingState(id: string, processingState: ProcessingState) {
    return this.runExclusive(async () => {
      const store = await this.readStore();
      const message = store.messages.find((entry) => entry.id === id);

      if (!message) {
        return null;
      }

      message.processingState = processingState;
      message.updatedAt = new Date().toISOString();
      await this.writeStore(store);
      return message;
    });
  }

  private runExclusive<T>(operation: () => Promise<T>) {
    // Serialize file access so overlapping webhook requests do not clobber each other's writes.
    const nextOperation = this.operationQueue.then(operation, operation);
    this.operationQueue = nextOperation.then(
      () => undefined,
      () => undefined,
    );
    return nextOperation;
  }

  private async readStore() {
    await this.ensureStoreFile();

    try {
      const raw = await readFile(this.storePath, 'utf8');
      const parsed = JSON.parse(raw) as Partial<StoreData>;

      return {
        users: Array.isArray(parsed.users) ? parsed.users : [],
        transactions: Array.isArray(parsed.transactions) ? parsed.transactions : [],
        messages: Array.isArray(parsed.messages) ? parsed.messages : [],
      } satisfies StoreData;
    } catch (error) {
      this.logger.error('Failed to read store file. Recreating a clean store.', error);
      const fallbackStore = this.createEmptyStore();
      await this.writeStore(fallbackStore);
      return fallbackStore;
    }
  }

  private async ensureStoreFile() {
    await mkdir(dirname(this.storePath), { recursive: true });

    try {
      await readFile(this.storePath, 'utf8');
    } catch {
      await this.writeStore(this.createEmptyStore());
    }
  }

  private async writeStore(store: StoreData) {
    try {
      await mkdir(dirname(this.storePath), { recursive: true });
      await writeFile(this.storePath, JSON.stringify(store, null, 2), 'utf8');
    } catch (error) {
      this.logger.error('Failed to write store file.', error);
    }
  }

  private createEmptyStore(): StoreData {
    return {
      users: [],
      transactions: [],
      messages: [],
    };
  }

  private generateId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
