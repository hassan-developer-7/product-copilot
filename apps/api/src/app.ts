import { AiModule } from './ai';
import { ApprovalsModule } from './approvals';
import { ProposalModule } from './proposals';
import { ProductsModule } from './products';
import { randomUUID } from 'node:crypto';
import type { NextFunction, Response } from 'express';
import { AuthModule } from './auth';
import { AuditModule, Audit } from './audit';
import { SafeErrors, type Context } from './http';
import { Controller, Get, Module } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { healthResponseSchema, type HealthResponse } from '@copilot/shared';

@Controller('health')
class HealthController {
  @Get()
  health(): HealthResponse {
    return healthResponseSchema.parse({ status: 'ok' });
  }
}

@Module({
  imports: [
    AiModule,
    ProposalModule,
    ApprovalsModule,
    ProductsModule,
    AuthModule,
    AuditModule,
  ],
  controllers: [HealthController],
})
class AppModule {}

export async function createApp() {
  const app = await NestFactory.create(AppModule, {
    logger: false,
    abortOnError: false,
  });
  app.use((req: Context, res: Response, next: NextFunction) => {
    req.correlationId = randomUUID();
    res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.useGlobalFilters(new SafeErrors(app.get(Audit)));
  app.setGlobalPrefix('api');
  return app;
}
