import { useEffect, useState, useRef } from 'react';
import {
  filters,
  createSchema,
  patchSchema,
  pageSchema,
  productSchema,
  type Product,
} from '@copilot/shared';
import { api, ApiError, explain } from './api';
function Editor({
  row,
  close,
  save,
  busy,
  error,
}: {
  row: Product | null;
  close: () => void;
  save: (data: unknown, row: Product | null) => void;
  busy: boolean;
  error: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const [message, setMessage] = useState('');
  useEffect(() => {
    ref.current?.showModal();
  }, []);
  return (
    <dialog
      ref={ref}
      onCancel={(e) => {
        e.preventDefault();
        if (!busy) close();
      }}
      aria-label="Product details"
    >
      <form
        className="grid gap-4"
        onSubmit={(e) => {
          e.preventDefault();
          const fields = Object.fromEntries(new FormData(e.currentTarget));
          const parsed = createSchema.safeParse({
            name: fields.name,
            sku: row?.sku ?? fields.sku,
            price: fields.price,
            stock: Number(fields.stock),
            category: fields.category,
            description: fields.description,
          });
          if (!parsed.success)
            return setMessage(
              'Check ' +
                String(parsed.error.issues[0].path[0]) +
                '. Use a valid SKU and a price with at most two decimals.',
            );
          setMessage('');
          if (!row) return save(parsed.data, null);
          const changes = Object.fromEntries(
            Object.entries({ ...parsed.data, status: fields.status }).filter(
              ([key, v]) =>
                key !== 'sku' && v !== (row[key as keyof Product] ?? ''),
            ),
          );
          if (!Object.keys(changes).length)
            return setMessage('Change a field before saving.');
          save(changes, row);
        }}
      >
        <h2>{row ? 'Edit product' : 'New product'}</h2>
        <label>
          Product name
          <input
            name="name"
            defaultValue={row?.name}
            required
            maxLength={120}
          />
        </label>
        <div className="grid grid-cols-2 gap-3">
          <label>
            SKU
            <input
              name="sku"
              disabled={!!row}
              defaultValue={row?.sku}
              required
              maxLength={32}
            />
          </label>
          <label>
            Category
            <input
              name="category"
              defaultValue={row?.category}
              required
              maxLength={60}
            />
          </label>
          <label>
            Price (USD)
            <input
              name="price"
              inputMode="decimal"
              defaultValue={row?.price}
              required
              placeholder="0.00"
            />
          </label>
          <label>
            Stock
            <input
              name="stock"
              type="number"
              defaultValue={row?.stock}
              min="0"
              max="1000000"
              required
            />
          </label>
        </div>
        {row && (
          <label>
            Status
            <select name="status" defaultValue={row.status}>
              <option>DRAFT</option>
              <option>ACTIVE</option>
            </select>
          </label>
        )}
        <label>
          Description
          <textarea
            name="description"
            rows={4}
            maxLength={2000}
            defaultValue={row?.description ?? ''}
          />
        </label>
        {(message || error) && <p role="alert">{message || error}</p>}
        <div className="flex justify-end gap-2">
          <button type="button" disabled={busy} onClick={close}>
            Cancel
          </button>
          <button disabled={busy} className="primary">
            {busy ? 'Saving…' : row ? 'Save changes' : 'Create draft'}
          </button>
        </div>
      </form>
    </dialog>
  );
}

export function Catalog({
  admin,
  revision,
}: {
  admin: boolean;
  revision: number;
}) {
  const [rows, setRows] = useState<Product[]>([]);
  const [more, setMore] = useState(false);
  const [query, setQuery] = useState('');
  const [offset, setOffset] = useState(0);
  const [reload, setReload] = useState(0);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [editing, setEditing] = useState<Product | null>();
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  useEffect(() => {
    let current = true;
    setLoading(true);
    api(pageSchema, 'products?' + query + '&offset=' + offset)
      .then((page) => {
        if (!current) return;
        if (offset > 0 && !page.items.length) {
          setOffset(0);
          return;
        }
        setRows(page.items);
        setMore(page.hasMore);
      })
      .catch((e) => {
        if (current) {
          setError(explain(e));
          setRows([]);
          setMore(false);
        }
      })
      .finally(() => {
        if (current) setLoading(false);
      });
    return () => {
      current = false;
    };
  }, [query, offset, revision, reload]);
  async function save(data: unknown, row: Product | null) {
    if (busy) return;
    setBusy(true);
    setError('');
    setNotice('');
    try {
      const saved = row
        ? await api(
            productSchema,
            'products/' + row.id,
            'PATCH',
            patchSchema.parse({ changes: data, expectedVersion: row.version }),
          )
        : await api(productSchema, 'products', 'POST', data);
      setNotice(saved.sku + ' saved · ' + saved.status);
      setEditing(undefined);
      setOffset(0);
      setReload((n) => n + 1);
    } catch (e) {
      setError(explain(e));
      if (e instanceof ApiError && e.status === 409) {
        if (row) setEditing(undefined);
        setReload((n) => n + 1);
      }
    } finally {
      setBusy(false);
    }
  }
  return (
    <section className="min-w-0">
      <div className="flex items-center justify-between gap-3 mb-6">
        <h1>Products</h1>
        {admin && (
          <button
            className="primary"
            disabled={busy}
            onClick={() => {
              setError('');
              setEditing(null);
            }}
          >
            ＋ New product
          </button>
        )}
      </div>
      <div className="panel overflow-hidden">
        <form
          className="p-4 flex flex-wrap items-center gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            const values = Object.fromEntries(
              [...new FormData(e.currentTarget)].filter(([, v]) => v),
            );
            if (!filters.safeParse(values).success)
              return setError(
                'Check your filters. Prices allow two decimal places. Stock must be a whole number.',
              );
            setError('');
            setNotice('');
            setOffset(0);
            setQuery(
              new URLSearchParams(values as Record<string, string>).toString(),
            );
            setReload((n) => n + 1);
          }}
          onReset={() => {
            setQuery('');
            setOffset(0);
            setError('');
            setNotice('');
          }}
        >
          <input
            className="flex-1 min-w-40"
            name="search"
            aria-label="Search"
            placeholder="Search name or SKU"
            type="search"
          />
          <select
            className="w-auto"
            name="status"
            aria-label="Status"
            onChange={(e) => e.currentTarget.form?.requestSubmit()}
          >
            <option value="">All current</option>
            <option>DRAFT</option>
            <option>ACTIVE</option>
            <option>ARCHIVED</option>
          </select>
          <button>Search</button>
          <button type="reset" className="link">
            Clear
          </button>
          <details className="w-full">
            <summary className="cursor-pointer font-medium text-teal-900">
              More filters
            </summary>
            <div className="mt-3 grid grid-cols-2 sm:grid-cols-5 gap-2">
              {['category', 'minPrice', 'maxPrice', 'minStock', 'maxStock'].map(
                (key, i) => (
                  <label key={key}>
                    {
                      [
                        'Category',
                        'Min price',
                        'Max price',
                        'Min stock',
                        'Max stock',
                      ][i]
                    }
                    <input name={key} />
                  </label>
                ),
              )}
            </div>
          </details>
        </form>
        {error && editing === undefined && (
          <p className="p-4" role="alert">
            {error}
          </p>
        )}
        {notice && (
          <p className="bg-emerald-50 px-4 py-2" role="status">
            {notice}
          </p>
        )}
        <div className="overflow-auto">
          <table className="w-full text-left">
            <thead>
              <tr>
                {[
                  'Product',
                  'Category',
                  'Price',
                  'Stock',
                  'Status',
                  ...(admin ? ['Actions'] : []),
                ].map((h) => (
                  <th key={h}>{h}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {!loading &&
                rows.map((p) => (
                  <tr key={p.id}>
                    <td>
                      <details>
                        <summary className="cursor-pointer font-semibold">
                          {p.name}
                        </summary>
                        <p className="max-w-60 my-2 whitespace-pre-wrap">
                          {p.description || 'No description'}
                        </p>
                        <p className="muted">
                          Updated {new Date(p.updatedAt).toLocaleString()}
                        </p>
                      </details>
                      <code className="muted">{p.sku}</code>
                    </td>
                    <td>{p.category}</td>
                    <td>${p.price}</td>
                    <td>{p.stock}</td>
                    <td>
                      <small className={p.status}>{p.status}</small>
                    </td>
                    {admin && (
                      <td>
                        <div className="flex">
                          {p.status !== 'ARCHIVED' && (
                            <button
                              className="link"
                              disabled={busy}
                              onClick={() => {
                                setError('');
                                setEditing(p);
                              }}
                            >
                              Edit
                            </button>
                          )}
                          <button
                            disabled={busy}
                            className="link"
                            onClick={() =>
                              save(
                                {
                                  status:
                                    p.status === 'ARCHIVED'
                                      ? 'DRAFT'
                                      : 'ARCHIVED',
                                },
                                p,
                              )
                            }
                          >
                            {p.status === 'ARCHIVED' ? 'Restore' : 'Archive'}
                          </button>
                        </div>
                      </td>
                    )}
                  </tr>
                ))}
            </tbody>
          </table>
        </div>
        {(loading || !rows.length) && (
          <p className="muted text-center p-12">
            {loading ? 'Loading products…' : 'No matching products'}
          </p>
        )}
        <footer className="flex justify-between items-center p-4 border-t border-stone-200">
          <span className="muted">Page {offset / 20 + 1}</span>
          <div className="flex gap-2">
            <button
              disabled={!offset || loading}
              onClick={() => setOffset(offset - 20)}
            >
              Previous
            </button>
            <button
              disabled={more === false || loading}
              onClick={() => setOffset(offset + 20)}
            >
              Next
            </button>
          </div>
        </footer>
      </div>
      {admin && editing !== undefined && (
        <Editor
          row={editing}
          close={() => {
            setEditing(undefined);
            setError('');
          }}
          save={save}
          busy={busy}
          error={error}
        />
      )}
    </section>
  );
}
