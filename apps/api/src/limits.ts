import { Injectable } from '@nestjs/common';
import { Fault } from './http';
function quotas() {
  const env = process.env;
  const fake =
    env.AI_PROVIDER === 'fake' &&
    ['test', 'development'].includes(env.NODE_ENV ?? '');
  const limit = (value: string | undefined, fallback?: number) =>
    value
      ? /^[1-9]\d*$/.test(value)
        ? Number(value)
        : NaN
      : (fallback ?? NaN);
  const rpm = limit(env.AI_PROVIDER_RPM_LIMIT, fake ? 1000 : undefined);
  const daily = limit(env.AI_PROVIDER_DAILY_LIMIT, fake ? 10000 : undefined);
  const actorRpm = limit(
    env.AI_ACTOR_PROVIDER_RPM_LIMIT,
    Math.min(10, Math.ceil(rpm / 2)),
  );
  const actorDaily = limit(
    env.AI_ACTOR_PROVIDER_DAILY_LIMIT,
    Math.floor(daily / 2),
  );
  if (
    ![rpm, daily, actorRpm, actorDaily].every(
      (n) => Number.isSafeInteger(n) && n > 0,
    ) ||
    rpm > 100000 ||
    actorRpm > rpm ||
    actorDaily > Math.floor(daily / 2)
  )
    throw new Fault(503, 'PROVIDER_UNAVAILABLE');
  return { rpm, daily, actorRpm, actorDaily };
}

type Bucket = { minute: number[]; count: number; day: number };
function current(bucket: Bucket | undefined, now: number, day: number): Bucket {
  return {
    minute: bucket?.minute.filter((t) => t > now - 60000) ?? [],
    count: bucket?.day === day ? bucket.count : 0,
    day,
  };
}

@Injectable()
export class AiRequestLimiter {
  private users = new Map<string, number[]>();
  private active = new Set<string>();
  private global?: Bucket;
  private actors = new Map<string, Bucket>();
  onModuleInit() {
    if (process.env.AI_PROVIDER) quotas();
  }
  acquire(id: string) {
    const now = Date.now();
    for (const [k, v] of this.users)
      if (v.at(-1)! <= now - 60000 && !this.active.has(k)) this.users.delete(k);
    const times = (this.users.get(id) ?? []).filter((t) => t > now - 60000);
    if (
      this.active.has(id) ||
      times.length >= 5 ||
      (!this.users.has(id) && this.users.size >= 4096)
    )
      throw new Fault(429, 'RATE_LIMIT');
    this.users.set(id, [...times, now]);
    this.active.add(id);
    return () => this.active.delete(id);
  }
  provider(id: string) {
    const { rpm, daily, actorRpm, actorDaily } = quotas();
    const now = Date.now(),
      day = Math.floor(now / 86400000);
    for (const [key, bucket] of this.actors)
      if (bucket.day !== day && bucket.minute.at(-1)! <= now - 60000)
        this.actors.delete(key);
    const global = current(this.global, now, day);
    const actor = current(this.actors.get(id), now, day);
    if (
      global.minute.length >= rpm ||
      global.count >= daily ||
      actor.minute.length >= actorRpm ||
      actor.count >= actorDaily ||
      (!this.actors.has(id) && this.actors.size >= 4096)
    )
      throw new Fault(429, 'PROVIDER_LIMIT');
    // No asynchronous work between checking both buckets and charging both.
    for (const bucket of [global, actor]) {
      bucket.minute.push(now);
      bucket.count++;
    }
    this.global = global;
    this.actors.set(id, actor);
  }
}
export function checkDeadline(deadline: number) {
  if (Date.now() >= deadline) throw new Fault(504, 'TIMEOUT');
}
export function charge(remaining: number, value: unknown) {
  // Conservative UTF-8 bytes plus envelope allowance, counting the entire conversation each call.
  const left = remaining - Buffer.byteLength(JSON.stringify(value)) - 256;
  if (left < 0) throw new Fault(429, 'INPUT_BUDGET');
  return left;
}
