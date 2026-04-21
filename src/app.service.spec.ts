import { AppService } from './app.service';

describe('AppService', () => {
  it('returns a healthy status payload', () => {
    const service = new AppService();
    const health = service.getHealth();

    expect(health.status).toBe('ok');
    expect(health.service).toBe('whatsapp-finance-bot');
    expect(typeof health.timestamp).toBe('string');
  });
});
