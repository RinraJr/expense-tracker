import {
  BadRequestException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import OpenAI from 'openai';
import { ParsedTransaction } from './types/parsed-transaction.type';
import { normalizeAmount } from './utils/normalize-amount';

type OpenAiParserResponse = ParsedTransaction;

@Injectable()
export class OpenAiParserService {
  private readonly logger = new Logger(OpenAiParserService.name);
  private readonly model: string;
  private client?: OpenAI;

  constructor(private readonly configService: ConfigService) {
    this.model = this.configService.get<string>('OPENAI_MODEL') ?? 'gpt-4.1-mini';
  }

  async parseFinanceMessage(
    message: string,
    timezone: string,
    currency: string,
  ): Promise<ParsedTransaction> {
    const prompt = [
      'You are a finance transaction extraction engine for WhatsApp chat messages.',
      'Return only valid JSON.',
      'If the message does not clearly describe a financial transaction, set type to "unknown".',
      'Infer direction as INCOME or EXPENSE.',
      `Default currency is ${currency}.`,
      `Assume the user timezone is ${timezone}.`,
      'Use ISO 8601 timestamps for occurredAtIso.',
      'Confidence must be a number between 0 and 1.',
    ].join(' ');

    try {
      const completion = await this.getClient().chat.completions.create({
        model: this.model,
        temperature: 0.1,
        response_format: { type: 'json_object' },
        messages: [
          {
            role: 'system',
            content: prompt,
          },
          {
            role: 'user',
            content: JSON.stringify({
              message,
              expectedSchema: {
                type: 'transaction | unknown',
                direction: 'INCOME | EXPENSE',
                amount: 15000,
                currency: currency,
                category: 'Food',
                merchant: 'Optional string',
                note: 'Optional string',
                occurredAtIso: new Date().toISOString(),
                confidence: 0.92,
                summary: 'Short user-facing summary',
                followUpQuestion: 'Optional question if confidence is low',
              },
            }),
          },
        ],
      });

      const content = completion.choices[0]?.message?.content;
      if (!content) {
        throw new InternalServerErrorException('OpenAI returned an empty response');
      }

      const parsed = JSON.parse(content) as OpenAiParserResponse;
      return this.normalizeParsedTransaction(parsed, message, currency);
    } catch (error) {
      this.logger.error('Failed to parse finance message', error);
      throw new InternalServerErrorException('Failed to parse finance message');
    }
  }

  private getClient() {
    if (this.client) {
      return this.client;
    }

    const apiKey = this.configService.get<string>('OPENAI_API_KEY');
    if (!apiKey) {
      throw new BadRequestException('OPENAI_API_KEY is required');
    }

    this.client = new OpenAI({ apiKey });
    return this.client;
  }

  private normalizeParsedTransaction(
    parsed: Partial<OpenAiParserResponse>,
    originalMessage: string,
    fallbackCurrency: string,
  ): ParsedTransaction {
    const safeType = parsed.type === 'unknown' ? 'unknown' : 'transaction';
    const safeDirection = parsed.direction === 'INCOME' ? 'INCOME' : 'EXPENSE';
    const safeAmount = this.resolveNormalizedAmount(parsed.amount, originalMessage);
    const safeConfidence =
      typeof parsed.confidence === 'number' && Number.isFinite(parsed.confidence)
        ? Math.max(0, Math.min(1, parsed.confidence))
        : 0;
    const safeOccurredAtIso =
      typeof parsed.occurredAtIso === 'string' && !Number.isNaN(Date.parse(parsed.occurredAtIso))
        ? parsed.occurredAtIso
        : new Date().toISOString();

    return {
      type: safeType,
      direction: safeDirection,
      amount: safeAmount,
      currency: parsed.currency?.trim() || fallbackCurrency,
      category: parsed.category?.trim() || 'Uncategorized',
      merchant: parsed.merchant?.trim() || null,
      note: parsed.note?.trim() || originalMessage,
      occurredAtIso: safeOccurredAtIso,
      confidence: safeConfidence,
      summary: parsed.summary?.trim() || 'Transaction recorded.',
      followUpQuestion: parsed.followUpQuestion?.trim() || null,
    };
  }

  private resolveNormalizedAmount(parsedAmount: unknown, originalMessage: string) {
    try {
      return normalizeAmount(originalMessage);
    } catch {
      if (typeof parsedAmount === 'number' && Number.isFinite(parsedAmount) && parsedAmount > 0) {
        return Math.round(parsedAmount);
      }

      return 0;
    }
  }
}
