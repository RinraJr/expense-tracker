import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { BotService } from '../bot/bot.service';
import { WebhookController } from './webhook.controller';

describe('WebhookController', () => {
  const createController = () => {
    const botService = {
      handleMessage: jest.fn().mockResolvedValue('ok'),
    } as unknown as jest.Mocked<BotService>;
    const configService = {
      get: jest.fn((key: string) => {
        if (key === 'VERIFY_TOKEN') {
          return 'verify-me';
        }

        return undefined;
      }),
    } as unknown as ConfigService;

    return {
      controller: new WebhookController(botService, configService),
      botService,
    };
  };

  const createResponse = () => {
    const response = {
      status: jest.fn().mockReturnThis(),
      send: jest.fn().mockReturnThis(),
    } as unknown as Response;

    return response;
  };

  it('returns challenge when verification token matches', () => {
    const { controller } = createController();
    const response = createResponse();

    controller.verifyWebhook(
      {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'verify-me',
        'hub.challenge': 'challenge-token',
      },
      response,
    );

    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.send).toHaveBeenCalledWith('challenge-token');
  });

  it('returns 403 when verification token does not match', () => {
    const { controller } = createController();
    const response = createResponse();

    controller.verifyWebhook(
      {
        'hub.mode': 'subscribe',
        'hub.verify_token': 'wrong-token',
        'hub.challenge': 'challenge-token',
      },
      response,
    );

    expect(response.status).toHaveBeenCalledWith(403);
    expect(response.send).toHaveBeenCalledWith('Forbidden');
  });

  it('ignores webhook payloads without messages', async () => {
    const { controller, botService } = createController();
    const response = createResponse();

    await controller.receiveWebhook({ entry: [] }, {}, response);

    expect(botService.handleMessage).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.send).toHaveBeenCalledWith('EVENT_RECEIVED');
  });

  it('ignores status-only updates', async () => {
    const { controller, botService } = createController();
    const response = createResponse();

    await controller.receiveWebhook(
      {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.status',
                      status: 'delivered',
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      {},
      response,
    );

    expect(botService.handleMessage).not.toHaveBeenCalled();
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.send).toHaveBeenCalledWith('EVENT_RECEIVED');
  });

  it('forwards parsed message text and sender to bot service', async () => {
    const { controller, botService } = createController();
    const response = createResponse();

    await controller.receiveWebhook(
      {
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: {
                    display_phone_number: '628123456789',
                  },
                  contacts: [
                    {
                      profile: {
                        name: 'Nadia',
                      },
                    },
                  ],
                  messages: [
                    {
                      id: 'wamid.HBgM',
                      from: '628111111111',
                      text: {
                        body: 'halo bot',
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      {},
      response,
    );

    expect(botService.handleMessage).toHaveBeenCalledWith('halo bot', '628111111111', {
      messageId: 'wamid.HBgM',
      profileName: 'Nadia',
      rawPayload: expect.objectContaining({
        body: expect.any(Object),
        headers: {},
      }),
      messageType: 'text',
      prebuiltReply: undefined,
      toNumber: '628123456789',
    });
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.send).toHaveBeenCalledWith('EVENT_RECEIVED');
  });

  it('uses image fallback text when receiving image messages', async () => {
    const { controller, botService } = createController();
    const response = createResponse();

    await controller.receiveWebhook(
      {
        entry: [
          {
            changes: [
              {
                value: {
                  metadata: {
                    display_phone_number: '628123456789',
                  },
                  contacts: [
                    {
                      profile: {
                        name: 'Nadia',
                      },
                    },
                  ],
                  messages: [
                    {
                      id: 'wamid.image',
                      from: '628111111111',
                      type: 'image',
                      image: {},
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      {},
      response,
    );

    expect(botService.handleMessage).toHaveBeenCalledWith(
      'I received an image. Please send your finance entry as text, for example "-20000 makan" or "Spent 45000 on lunch".',
      '628111111111',
      expect.objectContaining({
        messageId: 'wamid.image',
        messageType: 'image',
        prebuiltReply:
          'I received an image. Please send your finance entry as text, for example "-20000 makan" or "Spent 45000 on lunch".',
      }),
    );
    expect(response.status).toHaveBeenCalledWith(200);
    expect(response.send).toHaveBeenCalledWith('EVENT_RECEIVED');
  });

  it('finds messages safely in later entries and changes', async () => {
    const { controller, botService } = createController();
    const response = createResponse();

    await controller.receiveWebhook(
      {
        entry: [
          {
            changes: [
              {
                value: {
                  statuses: [
                    {
                      id: 'wamid.status',
                      status: 'read',
                    },
                  ],
                },
              },
            ],
          },
          {
            changes: [
              {
                value: {
                  metadata: {
                    phone_number_id: '987654321',
                  },
                  contacts: [
                    {
                      profile: {
                        name: 'Budi',
                      },
                    },
                  ],
                  messages: [
                    {
                      id: 'wamid.deep',
                      from: '628222222222',
                      type: 'text',
                      text: {
                        body: '/today',
                      },
                    },
                  ],
                },
              },
            ],
          },
        ],
      },
      {},
      response,
    );

    expect(botService.handleMessage).toHaveBeenCalledWith('/today', '628222222222', {
      messageId: 'wamid.deep',
      profileName: 'Budi',
      rawPayload: expect.objectContaining({
        body: expect.any(Object),
        headers: {},
      }),
      messageType: 'text',
      prebuiltReply: undefined,
      toNumber: '987654321',
    });
  });
});
