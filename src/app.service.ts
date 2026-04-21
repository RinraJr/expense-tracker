import { Injectable } from '@nestjs/common';

@Injectable()
export class AppService {
  getHealth() {
    return {
      status: 'ok',
      service: 'whatsapp-finance-bot',
      timestamp: new Date().toISOString(),
    };
  }
}
