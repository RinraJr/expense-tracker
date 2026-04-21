import { ConfigService } from '@nestjs/config';
import { OpenAiParserService } from './openai-parser.service';

describe('OpenAiParserService amount normalization', () => {
  const createService = () => {
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'OPENAI_MODEL') {
          return 'gpt-4.1-mini';
        }

        if (key === 'OPENAI_API_KEY') {
          return 'test-key';
        }

        return undefined;
      }),
    } as unknown as ConfigService;

    return new OpenAiParserService(configService);
  };

  it('uses normalized Indonesian amount from the original message when available', async () => {
    const service = createService();
    (
      service as unknown as {
        client: {
          chat: {
            completions: {
              create: jest.Mock;
            };
          };
        };
      }
    ).client = {
      chat: {
        completions: {
          create: jest.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    type: 'transaction',
                    direction: 'EXPENSE',
                    amount: 50,
                    currency: 'IDR',
                    category: 'Food',
                    occurredAtIso: '2026-04-21T10:00:00.000Z',
                    confidence: 0.95,
                    summary: 'ok',
                  }),
                },
              },
            ],
          }),
        },
      },
    };

    const parsed = await service.parseFinanceMessage(
      'Spent 50rb on lunch',
      'Asia/Jakarta',
      'IDR',
    );

    expect(parsed.amount).toBe(50000);
  });

  it('falls back to existing numeric parsing when message normalization does not apply', async () => {
    const service = createService();
    (
      service as unknown as {
        client: {
          chat: {
            completions: {
              create: jest.Mock;
            };
          };
        };
      }
    ).client = {
      chat: {
        completions: {
          create: jest.fn().mockResolvedValue({
            choices: [
              {
                message: {
                  content: JSON.stringify({
                    type: 'transaction',
                    direction: 'EXPENSE',
                    amount: 123456,
                    currency: 'IDR',
                    category: 'Bills',
                    occurredAtIso: '2026-04-21T10:00:00.000Z',
                    confidence: 0.95,
                    summary: 'ok',
                  }),
                },
              },
            ],
          }),
        },
      },
    };

    const parsed = await service.parseFinanceMessage(
      'Paid electricity bill yesterday',
      'Asia/Jakarta',
      'IDR',
    );

    expect(parsed.amount).toBe(123456);
  });
});
