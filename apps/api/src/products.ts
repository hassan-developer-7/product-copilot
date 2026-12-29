import {
  Controller,
  Get,
  Post,
  Patch,
  Injectable,
  Inject,
  Module,
  UseGuards,
  Req,
  Param,
  Query,
  Body,
} from '@nestjs/common';
import { z } from 'zod';
import {
  createSchema,
  patchSchema,
  filters,
  productSchema,
  pageSchema,
  sku,
  type Changes,
  type Product,
} from '@copilot/shared';
import { type Product as Row, Prisma } from '../generated/prisma/client';
import { Db, PrismaModule, type Tx } from './db';
import { AuthModule, AdminGuard, SessionGuard } from './auth';
import { Audit, AuditModule } from './audit';
import { admin, reader, Fault, type Actor, type Context } from './http';

function serialize(row: Row) {
  return productSchema.parse({
    ...row,
    price: row.price.toFixed(2),
    createdAt: row.createdAt.toISOString(),
    updatedAt: row.updatedAt.toISOString(),
  });
}
export function checkTransition(current: Product, changes: Changes) {
  if (
    current.status === 'ARCHIVED'
      ? changes.status !== 'DRAFT' || Object.keys(changes).length !== 1
      : changes.status === current.status
  )
    throw new Fault(409, 'BUSINESS_RULE_VIOLATION');
}
@Injectable()
export class ProductQueryService {
  constructor(@Inject(Db) private db: Db) {}
  async list(actor: Actor, input: unknown) {
    reader(actor);
    const q = filters.parse(input);
    const rows = await this.db.product.findMany({
      where: {
        status: q.status ?? { not: 'ARCHIVED' },
        category: q.category,
        price: { gte: q.minPrice, lte: q.maxPrice },
        stock: { gte: q.minStock, lte: q.maxStock },
        OR: q.search
          ? [
              { sku: { contains: q.search, mode: 'insensitive' } },
              { name: { contains: q.search, mode: 'insensitive' } },
            ]
          : undefined,
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      take: q.limit + 1,
      skip: q.offset,
    });
    return pageSchema.parse({
      items: rows.slice(0, q.limit).map(serialize),
      hasMore: rows.length > q.limit,
    });
  }
  async bySku(actor: Actor, input: unknown) {
    reader(actor);
    const row = await this.db.product.findUnique({
      where: { sku: sku.parse(input) },
    });
    if (!row) throw new Fault(404, 'NOT_FOUND');
    return serialize(row);
  }
  async get(actor: Actor, id: unknown) {
    reader(actor);
    const row = await this.db.product.findUnique({
      where: { id: z.uuid().parse(id) },
    });
    if (!row) throw new Fault(404, 'NOT_FOUND');
    return serialize(row);
  }
}
@Module({
  imports: [PrismaModule],
  providers: [ProductQueryService],
  exports: [ProductQueryService],
})
export class QueryModule {}

@Injectable()
export class ProductService {
  constructor(
    @Inject(Db) private db: Db,
    @Inject(Audit) private audit: Audit,
  ) {}
  manual(actor: Actor, input: unknown, id?: string) {
    admin(actor);
    return this.db.$transaction((tx) => this.write(tx, actor, input, id));
  }
  async write(
    tx: Tx,
    actor: Actor,
    input: unknown,
    id?: string,
    approvalId?: string,
  ) {
    admin(actor);
    let before: Product | undefined;
    let row: Row;
    if (id === undefined) {
      const data = createSchema.parse(input);
      try {
        row = await tx.product.create({ data: { ...data, status: 'DRAFT' } });
      } catch (e) {
        if (
          e instanceof Prisma.PrismaClientKnownRequestError &&
          e.code === 'P2002'
        )
          throw new Fault(409, 'DUPLICATE_SKU');
        throw e;
      }
    } else {
      const { changes, expectedVersion } = patchSchema.parse(input);
      const found = await tx.product.findUnique({
        where: { id: z.uuid().parse(id) },
      });
      if (!found) throw new Fault(404, 'NOT_FOUND');
      before = serialize(found);
      if (found.version !== expectedVersion)
        throw new Fault(409, 'STALE_PRODUCT_VERSION');
      checkTransition(before, changes);
      const updated = await tx.product.updateManyAndReturn({
        where: { id, version: expectedVersion },
        data: { ...changes, version: { increment: 1 } },
      });
      if (!updated.length) throw new Fault(409, 'STALE_PRODUCT_VERSION');
      row = updated[0];
    }
    const after = serialize(row);
    await this.audit.record(
      {
        actorId: actor.id,
        productId: row.id,
        approvalId,
        action: id ? 'UPDATE_PRODUCT' : 'CREATE_PRODUCT',
        outcome: 'SUCCESS',
        source: approvalId ? 'AI_APPROVED' : 'MANUAL',
        before,
        after,
        correlationId: actor.correlationId,
      },
      tx,
    );
    return after;
  }
}
@Controller('products')
@UseGuards(SessionGuard)
class ProductController {
  constructor(
    @Inject(ProductQueryService) private query: ProductQueryService,
    @Inject(ProductService) private products: ProductService,
  ) {}
  @Get() list(@Req() r: Context, @Query() q: unknown) {
    return this.query.list(r.actor, filters.parse(q));
  }
  @Get(':id') get(@Req() r: Context, @Param('id') id: string) {
    return this.query.get(r.actor, id);
  }
  @Post() @UseGuards(AdminGuard) create(
    @Req() r: Context,
    @Body() body: unknown,
  ) {
    return this.products.manual(r.actor, createSchema.parse(body));
  }
  @Patch(':id') @UseGuards(AdminGuard) patch(
    @Req() r: Context,
    @Param('id') id: string,
    @Body() body: unknown,
  ) {
    return this.products.manual(r.actor, patchSchema.parse(body), id);
  }
}
@Module({
  imports: [PrismaModule, AuditModule, AuthModule, QueryModule],
  controllers: [ProductController],
  providers: [ProductService],
  exports: [ProductService],
})
export class ProductsModule {}
