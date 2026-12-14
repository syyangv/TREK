import { GoogleCalendarRepository } from '../../../db/repositories/GoogleCalendarRepository';
import { GoogleCalendarClient } from './google-calendar.client';
import { GoogleCalendarController } from './google-calendar.controller';
import { GoogleCalendarService } from './google-calendar.service';
import { EntityManager } from '@mikro-orm/core';
import { Module } from '@nestjs/common';

@Module({
  // The repository is a factory over the context-resolving global EntityManager,
  // the same pattern MaintenanceModule uses: no entity backs these statements.
  controllers: [GoogleCalendarController],
  providers: [
    GoogleCalendarClient,
    GoogleCalendarService,
    {
      provide: GoogleCalendarRepository,
      useFactory: (em: EntityManager) => new GoogleCalendarRepository(em),
      inject: [EntityManager],
    },
  ],
  exports: [GoogleCalendarService, GoogleCalendarClient],
})
export class GoogleCalendarModule {}
