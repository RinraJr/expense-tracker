import { FileStorageService } from '../storage/file-storage.service';
import { TransactionRecord } from '../storage/storage.types';
import { WhatsAppService } from '../whatsapp/whatsapp.service';
import { BotService } from './bot.service';
import { OpenAiParserService } from './openai-parser.service';

describe('BotService', () => {
  const createService = () => {
    const storage = {
      createOrUpdateUser: jest.fn().mockResolvedValue({
        id: 'user-1',
        phoneNumber: '628111111111',
        displayName: 'Nadia',
        preferredCurrency: 'IDR',
        timezone: 'Asia/Jakarta',
        createdAt: '2026-04-21T10:00:00.000Z',
        updatedAt: '2026-04-21T10:00:00.000Z',
      }),
      saveMessageLog: jest.fn().mockImplementation(async (input) => ({
        id: input.messageId === 'SM-reply' ? 'reply-1' : 'log-1',
        createdAt: '2026-04-21T10:00:00.000Z',
        updatedAt: '2026-04-21T10:00:00.000Z',
        ...input,
      })),
      updateMessageProcessingState: jest.fn().mockResolvedValue(null),
      getTransactionsByUser: jest.fn().mockResolvedValue([]),
      getTransactionBySourceMessageSid: jest.fn().mockResolvedValue(null),
      getMessageLogBySid: jest.fn().mockResolvedValue(null),
      saveTransaction: jest.fn().mockImplementation(async (input) => ({
        id: 'txn-1',
        createdAt: '2026-04-21T10:00:00.000Z',
        updatedAt: '2026-04-21T10:00:00.000Z',
        ...input,
      })),
    } as unknown as jest.Mocked<FileStorageService>;

    const whatsAppService = {
      sendMessage: jest.fn().mockResolvedValue(null),
    } as unknown as jest.Mocked<WhatsAppService>;

    const openAiParserService = {
      parseFinanceMessage: jest.fn(),
    } as unknown as OpenAiParserService;

    return {
      service: new BotService(storage, whatsAppService, openAiParserService),
      storage,
      whatsAppService,
      openAiParserService,
    };
  };

  beforeEach(() => {
    jest.useFakeTimers().setSystemTime(new Date('2026-04-21T10:00:00.000Z'));
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  it('returns today summary for /today without calling OpenAI', async () => {
    const { service, storage, whatsAppService, openAiParserService } = createService();
    storage.getTransactionsByUser.mockResolvedValue([
      createTransaction({ direction: 'INCOME', amount: 125000 }),
      createTransaction({ direction: 'EXPENSE', amount: 30000 }),
    ]);

    const response = await service.handleMessage('/today', '628111111111', {
      messageId: 'SM-today',
      profileName: 'Nadia',
      toNumber: '123456789',
    });

    expect(response).toContain("Today's Summary");
    expect(response).toContain('Income: Rp125.000');
    expect(response).toContain('Expense: Rp30.000');
    expect(response).toContain('Balance: Rp95.000');
    expect(openAiParserService.parseFinanceMessage).not.toHaveBeenCalled();
    expect(storage.getTransactionsByUser).toHaveBeenCalledTimes(1);
    expect(whatsAppService.sendMessage).toHaveBeenCalledWith('628111111111', response);
  });

  it('returns month summary grouped by category for /month', async () => {
    const { service, storage, openAiParserService } = createService();
    storage.getTransactionsByUser.mockResolvedValue([
      createTransaction({ direction: 'INCOME', amount: 5000000, category: 'Salary' }),
      createTransaction({ direction: 'EXPENSE', amount: 950000, category: 'Food' }),
      createTransaction({ direction: 'EXPENSE', amount: 800000, category: 'Transport' }),
    ]);

    const response = await service.handleMessage('/month', '628111111111', {
      messageId: 'SM-month',
      profileName: 'Nadia',
      toNumber: '123456789',
    });

    expect(response).toContain('April 2026 Summary');
    expect(response).toContain('Income: Rp5.000.000');
    expect(response).toContain('Expense: Rp1.750.000');
    expect(response).toContain('Balance: Rp3.250.000');
    expect(response).toContain('Expenses by category:');
    expect(response).toContain('- Food: Rp950.000');
    expect(response).toContain('- Transport: Rp800.000');
    expect(response).toContain('Income by category:');
    expect(response).toContain('- Salary: Rp5.000.000');
    expect(openAiParserService.parseFinanceMessage).not.toHaveBeenCalled();
  });

  it('uses fallback parser for signed shortcut messages without calling OpenAI', async () => {
    const { service, storage, whatsAppService, openAiParserService } = createService();

    const response = await service.handleMessage('-20000 makan', '628111111111', {
      messageId: 'SM-shortcut',
      profileName: 'Nadia',
      toNumber: '123456789',
    });

    expect(openAiParserService.parseFinanceMessage).not.toHaveBeenCalled();
    expect(storage.saveTransaction).toHaveBeenCalledTimes(1);
    expect(storage.saveTransaction).toHaveBeenCalledWith(
      expect.objectContaining({
        direction: 'EXPENSE',
        category: 'Makan',
        currency: 'IDR',
        sourceMessage: '-20000 makan',
        sourceMessageSid: 'SM-shortcut',
      }),
    );
    expect(response).toContain('Saved expense: IDR 20,000');
    expect(response).toContain('Category: Makan');
    expect(whatsAppService.sendMessage).toHaveBeenCalledWith('628111111111', response);
  });

  it('falls back to OpenAI for complex messages', async () => {
    const { service, storage, openAiParserService } = createService();
    openAiParserService.parseFinanceMessage = jest.fn().mockResolvedValue({
      type: 'transaction',
      direction: 'EXPENSE',
      amount: 45000,
      currency: 'IDR',
      category: 'Food',
      merchant: 'Gacoan',
      note: 'Spent 45000 on lunch at Gacoan',
      occurredAtIso: '2026-04-21T10:00:00.000Z',
      confidence: 0.95,
      summary: 'Transaction recorded.',
      followUpQuestion: null,
    });

    const response = await service.handleMessage('Spent 45000 on lunch at Gacoan', '628111111111', {
      messageId: 'SM-openai',
      profileName: 'Nadia',
      toNumber: '123456789',
    });

    expect(openAiParserService.parseFinanceMessage).toHaveBeenCalledTimes(1);
    expect(storage.saveTransaction).toHaveBeenCalledTimes(1);
    expect(response).toContain('Saved expense: IDR 45,000');
    expect(response).toContain('Category: Food');
  });

  it('reuses stored transactions for duplicate message ids', async () => {
    const { service, storage, openAiParserService, whatsAppService } = createService();
    storage.getMessageLogBySid.mockResolvedValue({
      id: 'reply-1',
      userId: 'user-1',
      messageId: 'SM-duplicate-reply',
      direction: 'OUTBOUND',
      fromNumber: '123456789',
      toNumber: '628111111111',
      body: 'Saved income: IDR 100,000\nCategory: Bonus',
      rawPayload: {},
      processingState: 'PARSED',
      createdAt: '2026-04-21T10:00:00.000Z',
      updatedAt: '2026-04-21T10:00:00.000Z',
    });
    storage.getTransactionBySourceMessageSid.mockResolvedValue(
      createTransaction({
        id: 'txn-duplicate',
        sourceMessageSid: 'SM-duplicate',
        direction: 'INCOME',
        amount: 100000,
        category: 'Bonus',
      }),
    );

    const response = await service.handleMessage('+100000 bonus', '628111111111', {
      messageId: 'SM-duplicate',
      profileName: 'Nadia',
      toNumber: '123456789',
    });

    expect(openAiParserService.parseFinanceMessage).not.toHaveBeenCalled();
    expect(storage.saveTransaction).not.toHaveBeenCalled();
    expect(whatsAppService.sendMessage).not.toHaveBeenCalled();
    expect(response).toContain('Saved income: IDR 100,000');
    expect(response).toContain('Category: Bonus');
  });

  it('returns prebuilt fallback replies for unsupported message types', async () => {
    const { service, storage, openAiParserService, whatsAppService } = createService();

    const response = await service.handleMessage(
      'I received an image. Please send your finance entry as text.',
      '628111111111',
      {
        messageId: 'SM-image',
        profileName: 'Nadia',
        toNumber: '123456789',
        prebuiltReply: 'I received an image. Please send your finance entry as text.',
        messageType: 'image',
      },
    );

    expect(openAiParserService.parseFinanceMessage).not.toHaveBeenCalled();
    expect(storage.saveTransaction).not.toHaveBeenCalled();
    expect(response).toBe('I received an image. Please send your finance entry as text.');
    expect(whatsAppService.sendMessage).toHaveBeenCalledWith(
      '628111111111',
      'I received an image. Please send your finance entry as text.',
    );
  });

  it('skips duplicate processing when the inbound message id already exists', async () => {
    const { service, storage, openAiParserService, whatsAppService } = createService();
    storage.getMessageLogBySid
      .mockResolvedValueOnce({
        id: 'log-duplicate',
        userId: 'user-1',
        messageId: 'SM-existing',
        direction: 'INBOUND',
        fromNumber: '123456789',
        toNumber: '628111111111',
        body: 'halo',
        rawPayload: {},
        processingState: 'RECEIVED',
        createdAt: '2026-04-21T10:00:00.000Z',
        updatedAt: '2026-04-21T10:00:00.000Z',
      })
      .mockResolvedValueOnce({
        id: 'reply-existing',
        userId: 'user-1',
        messageId: 'SM-existing-reply',
        direction: 'OUTBOUND',
        fromNumber: '123456789',
        toNumber: '628111111111',
        body: 'already processed',
        rawPayload: {},
        processingState: 'PARSED',
        createdAt: '2026-04-21T10:00:00.000Z',
        updatedAt: '2026-04-21T10:00:00.000Z',
      });

    const response = await service.handleMessage('halo', '628111111111', {
      messageId: 'SM-existing',
      profileName: 'Nadia',
      toNumber: '123456789',
    });

    expect(response).toBe('already processed');
    expect(storage.createOrUpdateUser).not.toHaveBeenCalled();
    expect(storage.saveMessageLog).not.toHaveBeenCalled();
    expect(openAiParserService.parseFinanceMessage).not.toHaveBeenCalled();
    expect(whatsAppService.sendMessage).not.toHaveBeenCalled();
  });
});

function createTransaction(
  overrides: Partial<TransactionRecord> = {},
): TransactionRecord {
  return {
    id: overrides.id ?? 'txn-1',
    userId: overrides.userId ?? 'user-1',
    sourceMessageSid: overrides.sourceMessageSid ?? 'SM-1',
    direction: overrides.direction ?? 'EXPENSE',
    amount: overrides.amount ?? 10000,
    currency: overrides.currency ?? 'IDR',
    category: overrides.category ?? 'Food',
    merchant: overrides.merchant ?? null,
    note: overrides.note ?? null,
    occurredAt: overrides.occurredAt ?? '2026-04-21T10:00:00.000Z',
    sourceMessage: overrides.sourceMessage ?? 'sample',
    confidence: overrides.confidence ?? 0.95,
    createdAt: overrides.createdAt ?? '2026-04-21T10:00:00.000Z',
    updatedAt: overrides.updatedAt ?? '2026-04-21T10:00:00.000Z',
  };
}
