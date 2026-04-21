import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

@Injectable()
export class WhatsAppService {
  private readonly logger = new Logger(WhatsAppService.name);

  constructor(private readonly configService: ConfigService) {}

  async sendMessage(to: string, message: string) {
    const token = this.configService.get<string>('WHATSAPP_TOKEN');
    const phoneNumberId = this.configService.get<string>('PHONE_NUMBER_ID');

    if (!token || !phoneNumberId) {
      this.logger.warn('WhatsApp Cloud API credentials are missing. Skipping send.');
      return null;
    }

    const endpoint = `https://graph.facebook.com/v19.0/${phoneNumberId}/messages`;
    const payload = {
      messaging_product: 'whatsapp',
      to,
      type: 'text',
      text: {
        body: message,
      },
    };

    this.logger.log(`Sending WhatsApp Cloud API message to ${to}`);

    try {
      const response = await fetch(endpoint, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(payload),
      });

      const responseText = await response.text();
      if (!response.ok) {
        this.logger.error(`WhatsApp send failed: ${response.status} ${responseText}`);
        return null;
      }

      this.logger.log(`WhatsApp send success: ${responseText}`);
      return responseText;
    } catch (error) {
      this.logger.error('Unexpected error while sending WhatsApp message.', error);
      return null;
    }
  }
}
