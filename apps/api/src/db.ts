import { Module, Injectable } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { PrismaClient, Prisma } from '../generated/prisma/client';
import { databaseUrl } from './environment';
export type Tx = Prisma.TransactionClient;
@Injectable()
export class Db extends PrismaClient {
  constructor() {
    super({
      adapter: new PrismaPg({
        connectionString: databaseUrl(process.env.NODE_ENV === 'test'),
      }),
    });
  }
  async onModuleDestroy() {
    await this.$disconnect();
  }
}
@Module({ providers: [Db], exports: [Db] })
export class PrismaModule {}
