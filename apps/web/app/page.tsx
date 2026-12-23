'use client';

import { useEffect, useState } from 'react';
import { healthResponseSchema, type HealthResponse } from '@copilot/shared';

export default function Home() {
  const [status, setStatus] = useState<HealthResponse['status'] | 'checking' | 'unavailable'>('checking');

  useEffect(() => {
    const controller = new AbortController();
    async function checkHealth() {
      try {
        const response = await fetch('/api/health', { signal: controller.signal });
        if (!response.ok) throw new Error('Health check failed');
        setStatus(healthResponseSchema.parse(await response.json()).status);
      } catch {
        if (!controller.signal.aborted) setStatus('unavailable');
      }
    }
    void checkHealth();
    return () => controller.abort();
  }, []);

  return (
    <main className="grid min-h-screen place-content-center gap-5 bg-slate-950 text-center text-white">
      <h1 className="text-4xl font-semibold tracking-tight sm:text-6xl">Product Copilot</h1>
      <p role="status" className="font-mono text-sm text-slate-300">
        <span className={status === 'ok' ? 'text-emerald-400' : 'text-amber-400'}>●</span> API {status}
      </p>
    </main>
  );
}
