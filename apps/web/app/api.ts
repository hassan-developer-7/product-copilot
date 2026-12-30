import { errorSchema } from '@copilot/shared';
export class ApiError extends Error {
  constructor(
    public status: number,
    public code: string,
  ) {
    super(code);
  }
}
export async function api<T>(
  schema: { parse: (v: unknown) => T },
  path: string,
  method = 'GET',
  body?: unknown,
) {
  const res = await fetch('/api/' + path, {
    method,
    headers: body ? { 'Content-Type': 'application/json' } : {},
    body: JSON.stringify(body),
    cache: 'no-store',
  });
  if (!res.ok) {
    if (res.status === 401 && path !== 'auth/login' && path !== 'auth/me')
      window.dispatchEvent(new Event('session-ended'));
    const parsed = errorSchema.safeParse(await res.json().catch(() => null));
    throw new ApiError(
      res.status,
      parsed.success ? parsed.data.code : 'UNAVAILABLE',
    );
  }
  return schema.parse(await res.json());
}
export function explain(error: unknown) {
  if (!(error instanceof ApiError))
    return 'Could not confirm the response. Refresh before retrying.';
  switch (error.code) {
    case 'STALE_PRODUCT_VERSION':
      return 'This product changed. Review the refreshed version.';
    case 'DUPLICATE_SKU':
      return 'That SKU already exists.';
    case 'APPROVAL_EXPIRED':
      return 'This proposal expired.';
    case 'BUSINESS_RULE_VIOLATION':
      return 'This change is no longer allowed.';
  }
  return (
    (
      {
        400: 'Check the submitted fields.',
        401: 'Sign in again.',
        403: 'Access denied.',
        404: 'No matching record.',
        409: 'The record has already changed.',
        429: 'Request limit reached. Try again later.',
        503: 'Assistant unavailable. Check provider settings.',
        504: 'Assistant timed out.',
      } as Record<number, string>
    )[error.status] ?? 'Something went wrong. Check before retrying.'
  );
}
