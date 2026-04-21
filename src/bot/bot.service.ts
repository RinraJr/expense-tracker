import { Injectable, Logger } from '@nestjs/common';
import { FileStorageService } from '../storage/file-storage.service';
import {
  ProcessingState,
  StorageMetadata,
  TransactionDirection,
  TransactionRecord,
} from '../storage/storage.types';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { OpenAiParserService } from './openai-parser.service';
import { ParsedTransaction } from './types/parsed-transaction.type';
import { normalizeAmount } from './utils/normalize-amount';

@Injectable()
export class BotService {
  private readonly logger = new Logger(BotService.name);

  constructor(
    private readonly storage: FileStorageService,
    private readonly whatsAppService: WhatsAppService,
    private readonly openAiParserService: OpenAiParserService,
  ) {}

  async handleMessage(
    text: string,
    from: string,
    options: {
      messageId?: string;
      profileName?: string | null;
      rawPayload?: StorageMetadata;
      toNumber?: string;
      prebuiltReply?: string;
      messageType?: string | null;
    } = {},
  ) {
    const fromNumber = from.trim();
    const toNumber = options.toNumber?.trim() || 'whatsapp-cloud-api';
    const body = text.trim();
    const command = this.extractCommand(body);
    const messageId = options.messageId ?? this.generateMessageId();

    this.logger.log(`Processing inbound message from ${fromNumber}: ${body}`);

    const existingInboundLog = await this.storage.getMessageLogBySid(messageId);
    if (existingInboundLog) {
      const existingReplyLog = await this.storage.getMessageLogBySid(`${messageId}-reply`);
      this.logger.log(`Duplicate inbound message detected for ${messageId}, skipping processing.`);
      return existingReplyLog?.body ?? null;
    }

    const user = await this.storage.createOrUpdateUser({
      phoneNumber: fromNumber,
      displayName: options.profileName?.trim() || null,
    });

    const messageLog = await this.storage.saveMessageLog({
      userId: user.id,
      messageId,
      direction: 'INBOUND',
      fromNumber,
      toNumber,
      body,
      rawPayload: options.rawPayload ?? {},
      processingState: 'RECEIVED',
    });

    if (options.prebuiltReply) {
      this.logger.log(
        `Using prebuilt reply for ${options.messageType ?? 'unsupported'} message from ${fromNumber}`,
      );
      return this.respondToInboundMessageAndSend({
        inboundLogId: messageLog.id,
        inboundMessageSid: messageId,
        userId: user.id,
        fromNumber,
        toNumber,
        body: options.prebuiltReply,
        processingState: 'PARSED',
        metadata: {
          messageType: options.messageType ?? 'unknown',
          type: 'unsupported_message',
        },
      });
    }

    if (command) {
      const commandReply = await this.handleCommand(command, user.id, user.timezone);
      this.logger.log(`Parsed command "${command}" from ${fromNumber}`);
      return this.respondToInboundMessageAndSend({
        inboundLogId: messageLog.id,
        inboundMessageSid: messageId,
        userId: user.id,
        fromNumber,
        toNumber,
        body: commandReply,
        processingState: 'PARSED',
        metadata: {
          command,
          type: 'command',
        },
      });
    }

    const existingTransaction = await this.storage.getTransactionBySourceMessageSid(messageId);
    if (existingTransaction) {
      this.logger.log(`Reusing existing transaction for message ${messageId}`);
      return this.respondToInboundMessageAndSend({
        inboundLogId: messageLog.id,
        inboundMessageSid: messageId,
        userId: user.id,
        fromNumber,
        toNumber,
        body: this.buildTransactionReply(existingTransaction),
        processingState: 'PARSED',
        metadata: {
          parser: 'cached',
          transactionId: existingTransaction.id,
          type: 'transaction_saved',
        },
      });
    }

    let parsed = this.parseSignedTransaction(body, user.preferredCurrency);
    let parserType: 'fallback' | 'openai' = 'fallback';

    if (!parsed) {
      parserType = 'openai';
      try {
        parsed = await this.openAiParserService.parseFinanceMessage(
          body,
          user.timezone,
          user.preferredCurrency,
        );
        this.logger.log(`Parsed message from ${fromNumber} with OpenAI`);
      } catch {
        return this.respondToInboundMessageAndSend({
          inboundLogId: messageLog.id,
          inboundMessageSid: messageId,
          userId: user.id,
          fromNumber,
          toNumber,
          body: 'I hit a parsing issue while reading that message. Please try again in a moment.',
          processingState: 'FAILED',
          metadata: {
            type: 'parse_error',
          },
        });
      }
    } else {
      this.logger.log(`Parsed message from ${fromNumber} with fallback parser`);
    }

    if (parsed.type === 'unknown' || parsed.amount <= 0) {
      return this.respondToInboundMessageAndSend({
        inboundLogId: messageLog.id,
        inboundMessageSid: messageId,
        userId: user.id,
        fromNumber,
        toNumber,
        body:
          parsed.followUpQuestion ||
          "I couldn't confidently read that as a transaction. Try messages like 'Spent 45000 on lunch at Gacoan' or 'Received salary 5000000'.",
        processingState: 'FAILED',
        metadata: {
          type: 'unknown_transaction',
        },
      });
    }

    const transaction = await this.storage.saveTransaction({
      userId: user.id,
      sourceMessageSid: messageId,
      direction: parsed.direction,
      amount: Math.round(parsed.amount),
      currency: parsed.currency,
      category: parsed.category,
      merchant: parsed.merchant ?? null,
      note: parsed.note ?? null,
      occurredAt: new Date(parsed.occurredAtIso).toISOString(),
      sourceMessage: body,
      confidence: parsed.confidence,
    });

    return this.respondToInboundMessageAndSend({
      inboundLogId: messageLog.id,
      inboundMessageSid: messageId,
      userId: user.id,
      fromNumber,
      toNumber,
      body: this.buildTransactionReply(transaction, parsed),
      processingState: 'PARSED',
      metadata: {
        parser: parserType,
        transactionId: transaction.id,
        type: 'transaction_saved',
      },
    });
  }

  private async handleCommand(command: string, userId: string, timeZone: string) {
    switch (command) {
      case '/today':
        return this.buildTodaySummary(userId, timeZone);
      case '/month':
        return this.buildMonthSummary(userId, timeZone);
      case '/help':
        return this.buildHelpMessage();
      default:
        return ['Unknown command.', 'Send /help to see available commands.'].join('\n');
    }
  }

  private async buildTodaySummary(userId: string, timeZone: string) {
    const { start, end } = this.getTodayRange(timeZone);
    const transactions = await this.getTransactionsInRange(userId, start, end);
    const income = this.sumTransactions(transactions, 'INCOME');
    const expense = this.sumTransactions(transactions, 'EXPENSE');
    const balance = income - expense;

    return [
      "Today's Summary",
      `Income: ${this.formatCurrency(income)}`,
      `Expense: ${this.formatCurrency(expense)}`,
      `Balance: ${this.formatCurrency(balance)}`,
    ].join('\n');
  }

  private async buildMonthSummary(userId: string, timeZone: string) {
    const { start, end, label } = this.getMonthRange(timeZone);
    const transactions = await this.getTransactionsInRange(userId, start, end);
    const income = this.sumTransactions(transactions, 'INCOME');
    const expense = this.sumTransactions(transactions, 'EXPENSE');
    const balance = income - expense;
    const expenseLines = this.formatCategoryLines(transactions, 'EXPENSE');
    const incomeLines = this.formatCategoryLines(transactions, 'INCOME');

    return [
      `${label} Summary`,
      `Income: ${this.formatCurrency(income)}`,
      `Expense: ${this.formatCurrency(expense)}`,
      `Balance: ${this.formatCurrency(balance)}`,
      '',
      'Expenses by category:',
      ...expenseLines,
      '',
      'Income by category:',
      ...incomeLines,
    ].join('\n');
  }

  private buildHelpMessage() {
    return [
      'Available commands:',
      '/today - show today income, expense, and balance',
      '/month - show monthly summary grouped by category',
      '/help - show this help message',
    ].join('\n');
  }

  private async getTransactionsInRange(userId: string, start: Date, end: Date) {
    const transactions = await this.storage.getTransactionsByUser(userId);

    return transactions.filter((transaction) => {
      const occurredAt = new Date(transaction.occurredAt);
      return occurredAt >= start && occurredAt < end;
    });
  }

  private sumTransactions(
    transactions: TransactionRecord[],
    direction: TransactionDirection,
  ) {
    return transactions
      .filter((transaction) => transaction.direction === direction)
      .reduce((sum, transaction) => sum + transaction.amount, 0);
  }

  private formatCategoryLines(
    transactions: TransactionRecord[],
    direction: TransactionDirection,
  ) {
    const grouped = new Map<string, number>();

    for (const transaction of transactions) {
      if (transaction.direction !== direction) {
        continue;
      }

      grouped.set(transaction.category, (grouped.get(transaction.category) ?? 0) + transaction.amount);
    }

    if (grouped.size === 0) {
      return ['- None'];
    }

    return [...grouped.entries()]
      .sort((left, right) => right[1] - left[1])
      .map(([category, amount]) => `- ${category}: ${this.formatCurrency(amount)}`);
  }

  private async respondToInboundMessageAndSend(params: {
    inboundLogId: string;
    inboundMessageSid: string;
    userId: string;
    fromNumber: string;
    toNumber: string;
    body: string;
    processingState: ProcessingState;
    metadata: StorageMetadata;
  }) {
    await this.storage.updateMessageProcessingState(params.inboundLogId, params.processingState);

    await this.storage.saveMessageLog({
      userId: params.userId,
      messageId: `${params.inboundMessageSid}-reply`,
      direction: 'OUTBOUND',
      fromNumber: params.toNumber,
      toNumber: params.fromNumber,
      body: params.body,
      rawPayload: {
        inReplyTo: params.inboundMessageSid,
        ...params.metadata,
      },
      processingState: params.processingState,
    });

    this.logger.log(`Outgoing response to ${params.fromNumber}: ${params.body}`);
    await this.whatsAppService.sendMessage(params.fromNumber, params.body);
    return params.body;
  }

  private extractCommand(body: string) {
    const trimmedBody = body.trim();
    if (!trimmedBody.startsWith('/')) {
      return null;
    }

    return trimmedBody.split(/\s+/)[0]?.toLowerCase() || null;
  }

  private parseSignedTransaction(body: string, currency: string): ParsedTransaction | null {
    const match = body.match(/^(?<sign>[+-])\s*(?<amount>\S+)\s+(?<category>.+)$/);
    if (!match?.groups) {
      return null;
    }

    const { sign, amount, category } = match.groups;
    if (!category.trim()) {
      return null;
    }

    try {
      const normalizedAmount = normalizeAmount(amount);

      return {
        type: 'transaction',
        direction: sign === '+' ? 'INCOME' : 'EXPENSE',
        amount: normalizedAmount,
        currency,
        category: this.toTitleCase(category.trim()),
        merchant: null,
        note: body,
        occurredAtIso: new Date().toISOString(),
        confidence: 1,
        summary: 'Transaction recorded from signed shortcut.',
        followUpQuestion: null,
      };
    } catch {
      return null;
    }
  }

  private buildTransactionReply(transaction: TransactionRecord, parsed?: ParsedTransaction) {
    return [
      `Saved ${transaction.direction === 'EXPENSE' ? 'expense' : 'income'}: ${transaction.currency} ${transaction.amount.toLocaleString(
        'en-US',
        {
          minimumFractionDigits: 0,
          maximumFractionDigits: 2,
        },
      )}`,
      `Category: ${transaction.category}`,
      transaction.merchant ? `Merchant: ${transaction.merchant}` : null,
      `When: ${new Date(transaction.occurredAt).toISOString()}`,
      parsed && parsed.confidence < 0.7 && parsed.followUpQuestion
        ? `Check: ${parsed.followUpQuestion}`
        : null,
    ]
      .filter(Boolean)
      .join('\n');
  }

  private formatCurrency(amount: number) {
    return `Rp${amount.toLocaleString('id-ID', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 0,
    })}`;
  }

  private toTitleCase(value: string) {
    return value.replace(/\s+/g, ' ').replace(/\b\w/g, (char) => char.toUpperCase());
  }

  private getTodayRange(timeZone: string) {
    const now = new Date();
    const parts = this.getLocalDateParts(now, timeZone);
    const start = this.zonedDateTimeToUtc(parts.year, parts.month, parts.day, timeZone);

    const nextDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day));
    nextDay.setUTCDate(nextDay.getUTCDate() + 1);
    const end = this.zonedDateTimeToUtc(
      nextDay.getUTCFullYear(),
      nextDay.getUTCMonth() + 1,
      nextDay.getUTCDate(),
      timeZone,
    );

    return { start, end };
  }

  private getMonthRange(timeZone: string) {
    const now = new Date();
    const parts = this.getLocalDateParts(now, timeZone);
    const start = this.zonedDateTimeToUtc(parts.year, parts.month, 1, timeZone);

    const nextMonth = new Date(Date.UTC(parts.year, parts.month - 1, 1));
    nextMonth.setUTCMonth(nextMonth.getUTCMonth() + 1);
    const end = this.zonedDateTimeToUtc(
      nextMonth.getUTCFullYear(),
      nextMonth.getUTCMonth() + 1,
      1,
      timeZone,
    );
    const label = new Intl.DateTimeFormat('en-US', {
      month: 'long',
      year: 'numeric',
      timeZone,
    }).format(now);

    return { start, end, label };
  }

  private getLocalDateParts(date: Date, timeZone: string) {
    const formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    });
    const year = Number(
      formatter.formatToParts(date).find((part) => part.type === 'year')?.value,
    );
    const month = Number(
      formatter.formatToParts(date).find((part) => part.type === 'month')?.value,
    );
    const day = Number(
      formatter.formatToParts(date).find((part) => part.type === 'day')?.value,
    );

    return { year, month, day };
  }

  private zonedDateTimeToUtc(year: number, month: number, day: number, timeZone: string) {
    const utcGuess = Date.UTC(year, month - 1, day, 0, 0, 0);
    const offsetMs = this.getTimeZoneOffsetMs(new Date(utcGuess), timeZone);
    let timestamp = utcGuess - offsetMs;

    const adjustedOffsetMs = this.getTimeZoneOffsetMs(new Date(timestamp), timeZone);
    if (adjustedOffsetMs !== offsetMs) {
      timestamp = utcGuess - adjustedOffsetMs;
    }

    return new Date(timestamp);
  }

  private getTimeZoneOffsetMs(date: Date, timeZone: string) {
    const formatter = new Intl.DateTimeFormat('en-US', {
      timeZone,
      timeZoneName: 'shortOffset',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    });
    const timeZoneName = formatter
      .formatToParts(date)
      .find((part) => part.type === 'timeZoneName')?.value;

    if (!timeZoneName || timeZoneName === 'GMT') {
      return 0;
    }

    const match = timeZoneName.match(/GMT([+-])(\d{1,2})(?::?(\d{2}))?/);
    if (!match) {
      return 0;
    }

    const [, sign, hours, minutes] = match;
    const totalMinutes = Number(hours) * 60 + Number(minutes ?? '0');

    return (sign === '+' ? 1 : -1) * totalMinutes * 60 * 1000;
  }

  private generateMessageId() {
    return `${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }
}
