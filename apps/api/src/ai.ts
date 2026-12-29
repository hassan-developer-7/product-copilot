import {
  Injectable,
  Inject,
  Controller,
  Post,
  UseGuards,
  Req,
  Body,
  Module,
} from '@nestjs/common';
import { z } from 'zod';
import { chatInput, chatOutput } from '@copilot/shared';
import {
  AiProvider,
  FakeAiProvider,
  GeminiProvider,
  definitions,
  system,
  type Turn,
} from './provider';
import { AiToolExecutor, toolCall } from './tools';
import { AiRequestLimiter, charge, checkDeadline } from './limits';
import { QueryModule } from './products';
import { ProposalModule } from './proposals';
import { AuditModule } from './audit';
import { AuthModule, SessionGuard } from './auth';
import { Fault, reader, type Actor, type Context } from './http';

const reply = z.union([
  z.strictObject({ text: z.string().trim().min(1).max(8192) }),
  z.strictObject({ calls: z.array(toolCall).min(1) }),
]);
@Injectable()
export class AiService {
  constructor(
    @Inject(AiProvider) private provider: AiProvider,
    @Inject(AiRequestLimiter) private limiter: AiRequestLimiter,
    @Inject(AiToolExecutor) private executor: AiToolExecutor,
  ) {}
  async chat(actor: Actor, input: unknown) {
    reader(actor);
    const { message } = chatInput.parse(input);
    const release = this.limiter.acquire(actor.id);
    const signal = AbortSignal.timeout(20000);
    const deadline = Date.now() + 20000;
    // Keep the reservation until all work settles even if a transport ignores abort.
    const work = this.run(actor, message, signal, deadline).finally(release);
    return Promise.race([
      work,
      new Promise<never>((_, reject) =>
        signal.addEventListener(
          'abort',
          () => reject(new Fault(504, 'TIMEOUT')),
          { once: true },
        ),
      ),
    ]);
  }
  private async run(
    actor: Actor,
    message: string,
    signal: AbortSignal,
    deadline: number,
  ) {
    const contents: Turn['contents'] = [
      { role: 'user', parts: [{ text: message }] },
    ];
    const tools = definitions(actor.role === 'ADMIN');
    let remaining = 16000,
      attempts = 0;
    const correlationId = actor.correlationId;
    for (let count = 0; count < 5; count++) {
      checkDeadline(deadline);
      remaining = charge(remaining, { contents, tools, system });
      this.limiter.provider(actor.id);
      const raw = await this.provider
        .generate({ contents, tools, signal })
        .catch((e) => {
          if (signal.aborted) throw new Fault(504, 'TIMEOUT');
          if (e instanceof Fault && e.status === 429)
            throw new Fault(429, 'PROVIDER_LIMIT');
          throw new Fault(503, 'PROVIDER_UNAVAILABLE');
        });
      checkDeadline(deadline);
      if (signal.aborted) throw new Fault(504, 'TIMEOUT');
      // Bound inspection before Zod walks an untrusted array.
      const batch =
        raw &&
        typeof raw === 'object' &&
        'calls' in raw &&
        Array.isArray(raw.calls)
          ? raw.calls
          : [];
      if (batch.length > 4 - attempts) {
        await this.executor.rejectBatch(actor, batch, 'TOOL_BUDGET');
        throw new Fault(429, 'TOOL_BUDGET');
      }
      const parsed = reply.safeParse(raw);
      if (!parsed.success) {
        await this.executor.rejectBatch(actor, batch, 'MALFORMED_REPLY');
        throw new Fault(503, 'MALFORMED_REPLY');
      }
      if ('text' in parsed.data) {
        const text = parsed.data.text;
        if (
          Buffer.byteLength(text) >
          (this.provider instanceof FakeAiProvider ? 1024 : 4096)
        )
          throw new Fault(429, 'OUTPUT_BUDGET');
        if (
          /\b(?:created|updated|deleted|archived|restored|approved|executed|saved|applied)\b/i.test(
            text,
          ) &&
          /\b(?:successfully|I|we|has been|was|have been)\b/i.test(text)
        )
          throw new Fault(503, 'UNVERIFIED_ACTION');
        return chatOutput.parse({
          message: text,
          approvals: [],
          correlationId,
        });
      }
      const { calls } = parsed.data;
      attempts += calls.length;
      if (calls.length > 1 && calls.some((c) => c.name.startsWith('propose'))) {
        await this.executor.rejectBatch(actor, calls, 'AMBIGUOUS_PROPOSAL');
        throw new Fault(429, 'TOOL_BUDGET');
      }
      const responses = [];
      for (const call of calls) {
        const result = await this.executor.execute(actor, call, deadline);
        if (result.approval)
          return chatOutput.parse({
            message:
              'A product proposal is ready for your review. No product changes have been applied.',
            approvals: [result.approval],
            correlationId,
          });
        responses.push({
          functionResponse: {
            name: call.name,
            id: call.id,
            response: { data: result.data },
          },
        });
      }
      contents.push(
        {
          role: 'model',
          parts: calls.map(({ name, args, id, signature }) => ({
            functionCall: { name, args, id },
            thoughtSignature: signature,
          })),
        },
        { role: 'user', parts: responses },
      );
    }
    throw new Fault(429, 'PROVIDER_BUDGET');
  }
}
@Controller('ai')
@UseGuards(SessionGuard)
class AiController {
  constructor(@Inject(AiService) private ai: AiService) {}
  @Post('chat') chat(@Req() r: Context, @Body() body: unknown) {
    return this.ai.chat(r.actor, chatInput.parse(body));
  }
}
@Module({
  controllers: [AiController],
  imports: [AuthModule, AuditModule, QueryModule, ProposalModule],
  providers: [
    AiService,
    AiRequestLimiter,
    AiToolExecutor,
    {
      provide: AiProvider,
      useFactory: () =>
        process.env.AI_PROVIDER === 'fake' &&
        ['test', 'development'].includes(process.env.NODE_ENV ?? '')
          ? new FakeAiProvider()
          : new GeminiProvider(),
    },
  ],
})
export class AiModule {}
