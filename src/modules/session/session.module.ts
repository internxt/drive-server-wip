import { Module } from '@nestjs/common';
import { SequelizeModule } from '@nestjs/sequelize';
import { UserSessionModel } from './user-session.model';
import { SequelizeUserSessionRepository } from './user-session.repository';
import { UserSessionUseCases } from './user-session.usecase';

@Module({
  imports: [SequelizeModule.forFeature([UserSessionModel])],
  providers: [SequelizeUserSessionRepository, UserSessionUseCases],
  exports: [UserSessionUseCases],
})
export class SessionModule {}
