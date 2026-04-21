import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { FileStorageService } from '../storage/file-storage.service';
import { WhatsAppModule } from '../whatsapp/whatsapp.module';
import { BotService } from './bot.service';
import { OpenAiParserService } from './openai-parser.service';

@Module({
  imports: [ConfigModule, WhatsAppModule],
  providers: [BotService, OpenAiParserService, FileStorageService],
  exports: [BotService],
})
export class BotModule {}
