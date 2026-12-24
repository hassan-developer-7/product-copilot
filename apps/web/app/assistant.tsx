import { useEffect, useRef, useState } from 'react';
import {
  chatInput,
  chatOutput,
  approvalSchema,
  type ApprovalView,
} from '@copilot/shared';
import { api, explain } from './api';
type Entry = { question: string; answer: string; approval?: ApprovalView };
function Review({
  initial,
  refresh,
}: {
  initial: ApprovalView;
  refresh: () => void;
}) {
  const [row, setRow] = useState(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [unknown, setUnknown] = useState(false);
  const path = 'approvals/' + row.id;
  async function resolve(action?: 'approve' | 'reject') {
    if (busy) return;
    setBusy(true);
    setError('');
    try {
      let next;
      try {
        next = action
          ? await api(approvalSchema, path + '/' + action, 'POST', {})
          : await api(approvalSchema, path);
      } catch (e) {
        setError(explain(e));
        next = await api(approvalSchema, path);
      }
      setRow(next);
      setUnknown(false);
      if (
        next.status === 'APPROVED' ||
        next.reasonCode === 'STALE_PRODUCT_VERSION'
      )
        refresh();
    } catch (e) {
      setError(explain(e));
      setUnknown(true);
    } finally {
      setBusy(false);
    }
  }
  return (
    <div className="p-4 mt-3 rounded-xl bg-amber-50 border border-amber-200 grid gap-2">
      <strong>
        {row.operation === 'CREATE_PRODUCT' ? 'Create' : 'Update'} · {row.sku}
      </strong>
      {Object.entries(row.proposedChanges).map(([k, v]) => (
        <p key={k}>
          <b>{k}</b>{' '}
          {row.before && (
            <>{String(row.before[k as keyof typeof row.before] ?? '—')} → </>
          )}
          {String(v)}
        </p>
      ))}
      <p>Expires {new Date(row.expiresAt).toLocaleString()}</p>
      <strong>{unknown ? 'Check status' : row.status}</strong>
      {row.reasonCode && <p>{row.reasonCode.replaceAll('_', ' ')}</p>}
      {row.result && (
        <p>
          Saved {row.result.sku} · version {row.result.version} · USD{' '}
          {row.result.price} · stock {row.result.stock}
        </p>
      )}
      {error && <p role="alert">{error}</p>}
      {unknown ? (
        <button disabled={busy} onClick={() => resolve()}>
          Refresh status
        </button>
      ) : (
        row.status === 'PENDING' && (
          <>
            <p>No changes applied yet.</p>
            <div className="flex gap-2">
              <button
                disabled={busy}
                className="primary"
                onClick={() => resolve('approve')}
              >
                Approve
              </button>
              <button disabled={busy} onClick={() => resolve('reject')}>
                Reject
              </button>
            </div>
          </>
        )
      )}
    </div>
  );
}
export function Assistant({
  admin,
  refresh,
}: {
  admin: boolean;
  refresh: () => void;
}) {
  const [entries, setEntries] = useState<Entry[]>([]);
  const [pending, setPending] = useState('');
  const log = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (log.current) log.current.scrollTop = log.current.scrollHeight;
  }, [entries, pending]);
  return (
    <aside className="panel overflow-hidden flex flex-col xl:sticky xl:top-5">
      <div className="p-5 bg-teal-950 text-white">
        <h2>
          <span className="text-emerald-200">✦</span> Catalog assistant
        </h2>
        <p className="text-xs mt-1 text-teal-100">
          Each question starts a new request.
        </p>
      </div>
      <div
        ref={log}
        className="min-h-52 max-h-[55vh] overflow-auto p-5 space-y-4"
        aria-live="polite"
      >
        {!entries.length && !pending && (
          <>
            <h2>How can I help?</h2>
            <p className="muted">
              Look up a SKU or ask for a description suggestion.
              {admin
                ? ' Review any proposed changes before approving them.'
                : ''}
            </p>
          </>
        )}
        {entries.map((entry, i) => (
          <div key={i} className="space-y-3">
            <p className="rounded-xl bg-teal-50 p-3 ml-6">{entry.question}</p>
            <p className="whitespace-pre-wrap">{entry.answer}</p>
            {admin && entry.approval && (
              <Review initial={entry.approval} refresh={refresh} />
            )}
          </div>
        ))}
        {pending && <p>{pending} · Thinking…</p>}
      </div>
      <form
        className="p-4 grid gap-3 border-t border-stone-200"
        onSubmit={async (e) => {
          e.preventDefault();
          const form = e.currentTarget;
          const parsed = chatInput.safeParse(
            Object.fromEntries(new FormData(form)),
          );
          if (!parsed.success || pending) return;
          const question = parsed.data.message;
          setPending(question);
          form.reset();
          try {
            const result = await api(
              chatOutput,
              'ai/chat',
              'POST',
              parsed.data,
            );
            const card = result.approvals[0];
            setEntries((old) => [
              ...old,
              {
                question,
                answer: result.message,
                approval: card
                  ? { ...card, result: null, reasonCode: null }
                  : undefined,
              },
            ]);
          } catch (e) {
            setEntries((old) => [...old, { question, answer: explain(e) }]);
          } finally {
            setPending('');
          }
        }}
      >
        <textarea
          name="message"
          aria-label="Ask the assistant"
          placeholder="Ask about your catalog…"
          required
          maxLength={2000}
          disabled={!!pending}
        />
        <button className="primary" disabled={!!pending}>
          {pending ? 'Waiting…' : 'Send message ↑'}
        </button>
      </form>
    </aside>
  );
}
