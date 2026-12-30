'use client';
import { useEffect, useState } from 'react';
import { userSchema, loginSchema, empty, type User } from '@copilot/shared';
import { api, ApiError, explain } from './api';
import { Catalog } from './catalog';
import { Assistant } from './assistant';

function Brand() {
  return (
    <strong className="flex items-center gap-3 text-lg tracking-tight">
      <svg width="35" height="35" viewBox="0 0 36 36" aria-hidden>
        <rect width="36" height="36" rx="10" fill="#11584d" />
        <path
          d="M18 7 28 12.5 18 18 8 12.5Z M8 18 18 23.5 28 18 M8 23.5 18 29 28 23.5"
          stroke="#adf5cf"
          strokeWidth="2"
          fill="none"
          strokeLinejoin="round"
        />
      </svg>
      Product Copilot
    </strong>
  );
}
export default function Home() {
  const [user, setUser] = useState<User | null>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const [revision, setRevision] = useState(0);
  useEffect(() => {
    let live = true;
    function ended() {
      setUser(null);
      setError('Session ended. Please sign in again.');
    }
    api(userSchema, 'auth/me')
      .then((u) => {
        if (live) setUser(u);
      })
      .catch((e) => {
        if (live) {
          setUser(null);
          if (!(e instanceof ApiError && e.status === 401))
            setError(explain(e));
        }
      });
    window.addEventListener('session-ended', ended);
    return () => {
      live = false;
      window.removeEventListener('session-ended', ended);
    };
  }, []);
  if (user === undefined)
    return (
      <main className="grid min-h-screen place-items-center">
        Checking session…
      </main>
    );
  if (!user)
    return (
      <main className="login grid min-h-screen place-items-center p-5">
        <form
          className="panel w-full max-w-[410px] p-8 sm:p-10 grid gap-5"
          onSubmit={async (e) => {
            e.preventDefault();
            const data = loginSchema.safeParse(
              Object.fromEntries(new FormData(e.currentTarget)),
            );
            if (!data.success)
              return setError('Enter your email and password.');
            setBusy(true);
            setError('');
            try {
              setUser(await api(userSchema, 'auth/login', 'POST', data.data));
            } catch (e) {
              setError(
                e instanceof ApiError && e.status === 401
                  ? 'Incorrect email or password.'
                  : explain(e),
              );
            } finally {
              setBusy(false);
            }
          }}
        >
          <Brand />
          <div className="mt-4">
            <h1>Sign in</h1>
            <p className="muted mt-2">Access your product catalog.</p>
          </div>
          <label>
            Email
            <input
              name="email"
              type="email"
              required
              autoComplete="username"
              placeholder="you@company.com"
            />
          </label>
          <label>
            Password
            <input
              name="password"
              type="password"
              required
              autoComplete="current-password"
            />
          </label>
          {error && <p role="alert">{error}</p>}
          <button disabled={busy} className="primary">
            {busy ? 'Signing in…' : 'Sign in →'}
          </button>
        </form>
      </main>
    );
  const admin = user.role === 'ADMIN';
  return (
    <>
      <header className="border-b border-stone-200 bg-white">
        <div className="shell flex items-center justify-between flex-wrap gap-3 py-4">
          <Brand />
          <div className="flex items-center gap-3 flex-wrap">
            <span className="break-all">{user.email}</span>
            <small>{user.role}</small>
            <button
              disabled={busy}
              onClick={async () => {
                setBusy(true);
                try {
                  await api(empty, 'auth/logout', 'POST', {});
                  setError('');
                  setUser(null);
                } catch (e) {
                  setError(explain(e));
                } finally {
                  setBusy(false);
                }
              }}
            >
              Log out
            </button>
          </div>
        </div>
      </header>
      <main className="shell py-8">
        {error && <p role="alert">{error}</p>}
        <div className="grid items-start gap-6 xl:grid-cols-[minmax(0,1fr)_356px]">
          <Catalog admin={admin} revision={revision} />
          <Assistant admin={admin} refresh={() => setRevision((n) => n + 1)} />
        </div>
      </main>
    </>
  );
}
