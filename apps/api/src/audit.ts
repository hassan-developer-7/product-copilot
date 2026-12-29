import { Inject, Injectable, Module } from '@nestjs/common';
import { Db, PrismaModule, Tx } from './db';
import type { Prisma } from '../generated/prisma/client';
@Injectable()
export class Audit {
  constructor(@Inject(Db) private db: Db) {}
  async record(data: Prisma.AuditLogUncheckedCreateInput, tx: Tx = this.db) {
    await tx.auditLog.create({ data });
  }
}
@Module({ imports: [PrismaModule], providers: [Audit], exports: [Audit] })
export class AuditModule {}
