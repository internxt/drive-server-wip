import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { UserSessionModel } from './user-session.model';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { UserSessionService } from './user-session.service';

@Module({
  imports: [SequelizeModule.forFeature([UserSessionModel])],
  providers: [SequelizeUserSessionRepository, UserSessionService],
  exports: [UserSessionService],
})
export class SessionModule {}
