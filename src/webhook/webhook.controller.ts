import {
  Body,
  Controller,
  Get,
  Headers,
  HttpCode,
  Logger,
  Post,
  Query,
  Res,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Response } from 'express';
import { BotService } from '../bot/bot.service';
import { StorageMetadata } from '../storage/storage.types';

type MetaWebhookPayload = {
  entry?: Array<{
    changes?: Array<{
      value?: {
        metadata?: {
          display_phone_number?: string;
          phone_number_id?: string;
        };
        contacts?: Array<{
          profile?: {
            name?: string;
          };
        }>;
        statuses?: Array<{
          id?: string;
          status?: string;
          timestamp?: string;
        }>;
        messages?: Array<{
          id?: string;
          from?: string;
          type?: string;
          text?: {
            body?: string;
          };
          image?: {
            id?: string;
            caption?: string;
          };
        }>;
      };
    }>;
  }>;
};

type ExtractedWebhookEvent =
  | { kind: 'ignore'; reason: string }
  | {
      kind: 'message';
      id?: string;
      from: string;
      text: string;
      profileName: string | null;
      toNumber: string;
      messageType: string;
      isFallback: boolean;
    };

@Controller('webhook')
export class WebhookController {
  private readonly logger = new Logger(WebhookController.name);

  constructor(
    private readonly botService: BotService,
    private readonly configService: ConfigService,
  ) {}

  @Get()
  verifyWebhook(
    @Query() query: Record<string, string | undefined>,
    @Res() res: Response,
  ) {
    const mode = query['hub.mode'];
    const token = query['hub.verify_token'];
    const challenge = query['hub.challenge'];
    const verifyToken = this.configService.get<string>('VERIFY_TOKEN');

    if (mode === 'subscribe' && token && verifyToken && token === verifyToken && challenge) {
      this.logger.log('WhatsApp webhook verification successful.');
      return res.status(200).send(challenge);
    }

    this.logger.warn('WhatsApp webhook verification failed.');
    return res.status(403).send('Forbidden');
  }

  @Post()
  @HttpCode(200)
  async receiveWebhook(
    @Body() body: MetaWebhookPayload,
    @Headers() headers: Record<string, string | string[] | undefined>,
    @Res() res: Response,
  ) {
    this.logger.log(`Incoming WhatsApp webhook payload: ${JSON.stringify(body)}`);

    try {
      const event = this.extractIncomingEvent(body);
      if (event.kind === 'ignore') {
        this.logger.log(`Webhook ignored: ${event.reason}`);
        return res.status(200).send('EVENT_RECEIVED');
      }

      this.logger.log(
        `Parsed incoming ${event.messageType} message from ${event.from}: ${event.text}`,
      );
      await this.botService.handleMessage(event.text, event.from, {
        messageId: event.id,
        profileName: event.profileName,
        rawPayload: {
          headers,
          body,
        } as StorageMetadata,
        toNumber: event.toNumber,
        prebuiltReply: event.isFallback ? event.text : undefined,
        messageType: event.messageType,
      });
    } catch (error) {
      this.logger.error('Failed to process WhatsApp webhook payload.', error);
    }

    return res.status(200).send('EVENT_RECEIVED');
  }

  private extractIncomingEvent(body: MetaWebhookPayload): ExtractedWebhookEvent {
    let sawStatusUpdate = false;

    for (const entry of body.entry ?? []) {
      for (const change of entry.changes ?? []) {
        const value = change?.value;
        if (!value) {
          continue;
        }

        if ((value.statuses?.length ?? 0) > 0 && (value.messages?.length ?? 0) === 0) {
          sawStatusUpdate = true;
          continue;
        }

        for (const message of value.messages ?? []) {
          const from = message?.from?.trim();
          if (!from) {
            continue;
          }

          const messageType =
            message?.type?.trim() || (message?.text?.body ? 'text' : 'unknown');
          const toNumber =
            value.metadata?.display_phone_number?.trim() ||
            value.metadata?.phone_number_id?.trim() ||
            'whatsapp-cloud-api';
          const profileName = value.contacts?.[0]?.profile?.name?.trim() || null;

          if (messageType === 'text') {
            const text = message.text?.body?.trim();
            if (!text) {
              return { kind: 'ignore', reason: 'text message without body' };
            }

            return {
              kind: 'message',
              id: message.id,
              from,
              text,
              profileName,
              toNumber,
              messageType,
              isFallback: false,
            };
          }

          if (messageType === 'image') {
            const caption = message.image?.caption?.trim();
            return {
              kind: 'message',
              id: message.id,
              from,
              text:
                caption ||
                'I received an image. Please send your finance entry as text, for example "-20000 makan" or "Spent 45000 on lunch".',
              profileName,
              toNumber,
              messageType,
              isFallback: true,
            };
          }

          return {
            kind: 'message',
            id: message.id,
            from,
            text: `I received a ${messageType} message. Please send your finance entry as text.`,
            profileName,
            toNumber,
            messageType,
            isFallback: true,
          };
        }
      }
    }

    if (sawStatusUpdate) {
      return { kind: 'ignore', reason: 'status update' };
    }

    return { kind: 'ignore', reason: 'no supported messages found' };
  }
}
