import { Injectable } from '@nestjs/common';
import { Fault } from './http';
@Injectable()
export class AiRequestLimiter {
  private users = new Map<string, number[]>();
  private active = new Set<string>();
  private minute: number[] = [];
  private day = -1;
  private count = 0;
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
  provider(fake: boolean) {
    const rpm = fake ? 1000 : Number(process.env.AI_PROVIDER_RPM_LIMIT),
      daily = fake ? 10000 : Number(process.env.AI_PROVIDER_DAILY_LIMIT);
    if (![rpm, daily].every((n) => Number.isSafeInteger(n) && n > 0))
      throw new Fault(503, 'PROVIDER_UNAVAILABLE');
    const now = Date.now(),
      day = Math.floor(now / 86400000);
    if (this.day !== day) {
      this.day = day;
      this.count = 0;
    }
    this.minute = this.minute.filter((t) => t > now - 60000);
    if (this.minute.length >= Math.min(rpm, 100000) || this.count >= daily)
      throw new Fault(429, 'PROVIDER_LIMIT');
    this.minute.push(now);
    this.count++;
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
