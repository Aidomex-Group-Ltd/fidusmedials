import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpenCheck,
  Upload,
  Search,
  RefreshCw,
  PencilLine,
  AlertTriangle,
  CheckCircle2,
  History,
  Building2,
  FileSpreadsheet,
} from 'lucide-react';
import { catalogueService } from '../../services/api';
import { Badge } from '../../components/common/Badge';
import { Modal } from '../../components/common/Modal';
import { useToast } from '../../context/ToastContext';
import { useAuth } from '../../context/AuthContext';
import { parseWorkbook, extractCatalogueRows } from '../../services/workbook';

const PAGE_SIZE = 25;

const money = (amount, currency = 'UGX') =>
  amount === null || amount === undefined
    ? '—'
    : `${currency} ${Number(amount).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

const priceLabel = (item) => {
  if (item.unitPrice !== null && item.unitPrice !== undefined) return money(item.unitPrice, item.currency);
  if (item.priceMin !== null && item.priceMin !== undefined) {
    return `${money(item.priceMin, item.currency)} – ${money(item.priceMax, item.currency)}`;
  }
  return 'Price pending';
};

const STATUS_TONE = {
  active: 'success',
  verify: 'warning',
  inactive: 'neutral',
};

const EMPTY_EDIT = {
  id: '',
  code: '',
  name: '',
  unit: '',
  categoryCode: 'PHM',
  unitPrice: '',
  priceMin: '',
  priceMax: '',
  priceStatus: 'active',
  reason: '',
};

export const CatalogueAdmin = () => {
  const toast = useToast();
  const { user } = useAuth();
  const canManageGlobal = user?.role === 'System Administrator';
  const fileRef = useRef(null);

  const [meta, setMeta] = useState({ categories: [], departments: [], facilities: [] });
  const [items, setItems] = useState([]);
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [query, setQuery] = useState('');
  const [filters, setFilters] = useState({ category: '', department: '', priceStatus: '', includeInactive: true });
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [tab, setTab] = useState('items');

  const [edit, setEdit] = useState(null);
  const [saving, setSaving] = useState(false);

  const [importState, setImportState] = useState({ fileName: '', rows: [], issues: [], sheets: [], dry: null, busy: false });
  const [runs, setRuns] = useState([]);

  const loadMeta = useCallback(async () => {
    try {
      const res = await catalogueService.meta();
      setMeta(res.data || { categories: [], departments: [], facilities: [] });
    } catch (err) {
      toast.error(err.message || 'Could not load catalogue metadata.');
    }
  }, [toast]);

  const loadItems = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await catalogueService.search({
        q: query || undefined,
        category: filters.category || undefined,
        department: filters.department || undefined,
        priceStatus: filters.priceStatus || undefined,
        includeInactive: filters.includeInactive ? 1 : undefined,
        limit: PAGE_SIZE,
        offset: page * PAGE_SIZE,
        sort: 'code',
      });
      setItems(res.data?.items || []);
      setTotal(Number(res.data?.total || 0));
    } catch (err) {
      setError(err.message || 'Could not load the catalogue.');
    } finally {
      setLoading(false);
    }
  }, [query, filters, page]);

  const loadRuns = useCallback(async () => {
    try {
      const res = await catalogueService.imports({ limit: 10 });
      setRuns(res.data?.items || []);
    } catch {
      /* history is non-critical */
    }
  }, []);

  useEffect(() => { loadMeta(); }, [loadMeta]);
  useEffect(() => { loadItems(); }, [loadItems]);
  useEffect(() => { if (tab === 'import') loadRuns(); }, [tab, loadRuns]);

  const pages = Math.max(Math.ceil(total / PAGE_SIZE), 1);

  const stats = useMemo(() => {
    const active = items.filter((item) => item.priceStatus === 'active').length;
    const verify = items.filter((item) => item.priceStatus === 'verify').length;
    return { active, verify };
  }, [items]);

  const openEdit = (item) => {
    setEdit({
      id: item.id,
      code: item.code,
      name: item.name,
      unit: item.unit || '',
      categoryCode: item.categoryCode,
      unitPrice: item.globalPrice ?? item.unitPrice ?? '',
      priceMin: item.priceMin ?? '',
      priceMax: item.priceMax ?? '',
      priceStatus: item.priceStatus,
      reason: '',
    });
  };

  const saveItem = async (event) => {
    event.preventDefault();
    if (!edit) return;
    setSaving(true);
    try {
      await catalogueService.saveItem({
        id: edit.id,
        code: edit.code,
        name: edit.name,
        unit: edit.unit,
        categoryCode: edit.categoryCode,
        unitPrice: edit.unitPrice === '' ? null : Number(edit.unitPrice),
        priceMin: edit.priceMin === '' ? null : Number(edit.priceMin),
        priceMax: edit.priceMax === '' ? null : Number(edit.priceMax),
        priceStatus: edit.priceStatus,
        reason: edit.reason,
      });
      toast.success(`${edit.code} updated.`);
      setEdit(null);
      await loadItems();
      await loadMeta();
    } catch (err) {
      toast.error(err.message || 'Could not save the item.');
    } finally {
      setSaving(false);
    }
  };

  const onFile = async (event) => {
    const file = event.target.files?.[0];
    if (!file) return;
    setImportState({ fileName: file.name, rows: [], issues: [], sheets: [], dry: null, busy: true });
    try {
      const buffer = await file.arrayBuffer();
      const parsed = parseWorkbook(buffer);
      const extracted = extractCatalogueRows(parsed);
      setImportState({
        fileName: file.name,
        rows: extracted.rows,
        issues: extracted.issues,
        sheets: extracted.sheets,
        dry: null,
        busy: false,
      });
      toast.success(`Parsed ${extracted.rows.length} rows from ${file.name}.`);
    } catch (err) {
      setImportState({ fileName: file.name, rows: [], issues: [], sheets: [], dry: null, busy: false });
      toast.error(err.message || 'Could not read the workbook.');
    }
  };

  const runImport = async (dryRun) => {
    if (!importState.rows.length) return;
    setImportState((prev) => ({ ...prev, busy: true }));
    try {
      const res = await catalogueService.import({
        sourceFile: importState.fileName,
        rows: importState.rows,
        dryRun,
      });
      if (dryRun) {
        setImportState((prev) => ({ ...prev, dry: res.data, busy: false }));
        toast.success(`Preview ready: ${res.data?.summary?.accepted ?? 0} accepted.`);
      } else {
        toast.success(`Imported ${res.data?.summary?.inserted ?? 0} new and updated ${res.data?.summary?.updated ?? 0} items.`);
        setImportState({ fileName: '', rows: [], issues: [], sheets: [], dry: null, busy: false });
        if (fileRef.current) fileRef.current.value = '';
        await loadItems();
        await loadMeta();
        await loadRuns();
      }
    } catch (err) {
      setImportState((prev) => ({ ...prev, busy: false }));
      toast.error(err.message || 'Workbook import failed.');
    }
  };

  const summary = importState.dry?.summary;
  const previewIssues = importState.dry?.issues || importState.issues;

  return (
    <div className="admin-section">
      <div className="card">
        <div className="card-header" style={{ flexWrap: 'wrap', gap: '0.75rem' }}>
          <div>
            <h2 className="card-title"><BookOpenCheck size={18} /> Pricing catalogue</h2>
            <p className="card-subtitle">
              The Fidus Master Price List is the single source of truth for billable prices.
              Edits are versioned and every invoice snapshots the price it used.
            </p>
          </div>
          <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap' }}>
            <button className="btn btn-secondary btn-sm" onClick={() => { loadItems(); loadMeta(); }} disabled={loading}>
              <RefreshCw size={14} /> Refresh
            </button>
            <button className={`btn btn-sm ${tab === 'items' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('items')}>
              <BookOpenCheck size={14} /> Items
            </button>
            {canManageGlobal && (
              <button className={`btn btn-sm ${tab === 'import' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => setTab('import')}>
                <Upload size={14} /> Workbook import
              </button>
            )}
            {canManageGlobal && (
              <button className={`btn btn-sm ${tab === 'history' ? 'btn-primary' : 'btn-secondary'}`} onClick={() => { setTab('history'); loadRuns(); }}>
                <History size={14} /> Import history
              </button>
            )}
          </div>
        </div>

        {tab === 'items' && (
          <>
            <div style={{ padding: '0 1rem', display: 'grid', gridTemplateColumns: 'minmax(200px,2fr) repeat(4, minmax(120px,1fr))', gap: '0.5rem' }}>
              <label style={{ position: 'relative' }}>
                <Search size={15} style={{ position: 'absolute', left: 10, top: 12, color: 'var(--slate-400)' }} />
                <input
                  className="form-control"
                  style={{ paddingLeft: 32 }}
                  placeholder="Search name, code or description"
                  value={query}
                  onChange={(event) => { setQuery(event.target.value); setPage(0); }}
                />
              </label>
              <select className="form-control" value={filters.category} onChange={(event) => { setFilters((p) => ({ ...p, category: event.target.value })); setPage(0); }}>
                <option value="">All categories</option>
                {(meta.categories || []).map((category) => (
                  <option key={category.code} value={category.code}>{category.name} ({category.itemCount})</option>
                ))}
              </select>
              <select className="form-control" value={filters.department} onChange={(event) => { setFilters((p) => ({ ...p, department: event.target.value })); setPage(0); }}>
                <option value="">All departments</option>
                {(meta.departments || []).map((department) => (
                  <option key={department.name} value={department.name}>{department.name}</option>
                ))}
              </select>
              <select className="form-control" value={filters.priceStatus} onChange={(event) => { setFilters((p) => ({ ...p, priceStatus: event.target.value })); setPage(0); }}>
                <option value="">All price states</option>
                <option value="active">Active</option>
                <option value="verify">Verify price</option>
                <option value="inactive">Inactive</option>
              </select>
              <label className="form-control" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                <input
                  type="checkbox"
                  checked={filters.includeInactive}
                  onChange={(event) => { setFilters((p) => ({ ...p, includeInactive: event.target.checked })); setPage(0); }}
                />
                Include inactive
              </label>
            </div>

            <div style={{ display: 'flex', gap: '1rem', padding: '0.75rem 1rem', flexWrap: 'wrap' }}>
              <Badge variant="info">{total} items</Badge>
              <Badge variant="success">{stats.active} active on this page</Badge>
              {stats.verify > 0 && <Badge variant="warning">{stats.verify} awaiting a price</Badge>}
            </div>

            <div className="table-container">
              {error ? (
                <div className="table-empty">
                  <AlertTriangle size={18} /> {error}
                  <button className="btn btn-secondary btn-sm" onClick={loadItems}><RefreshCw size={14} /> Retry</button>
                </div>
              ) : (
                <table className="custom-table">
                  <thead>
                    <tr>
                      <th>Code</th>
                      <th>Item</th>
                      <th>Category</th>
                      <th>Unit</th>
                      <th>Price</th>
                      <th>Status</th>
                      <th>Source</th>
                      <th />
                    </tr>
                  </thead>
                  <tbody>
                    {loading && (
                      <tr><td colSpan={8} style={{ textAlign: 'center', padding: '1.5rem' }}>Loading catalogue…</td></tr>
                    )}
                    {!loading && !items.length && (
                      <tr><td colSpan={8} style={{ textAlign: 'center', padding: '1.5rem' }}>
                        No catalogue items yet. Import the Master Price List to get started.
                      </td></tr>
                    )}
                    {!loading && items.map((item) => (
                      <tr key={item.id}>
                        <td className="admin-mono">{item.code}</td>
                        <td>
                          <div style={{ fontWeight: 600 }}>{item.name}</div>
                          {item.description && <div style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>{item.description}</div>}
                        </td>
                        <td>{item.categoryName}</td>
                        <td>{item.unit || '—'}</td>
                        <td style={{ fontWeight: 700 }}>{priceLabel(item)}</td>
                        <td><Badge variant={STATUS_TONE[item.priceStatus] || 'neutral'}>{item.priceStatus}</Badge></td>
                        <td style={{ fontSize: '0.75rem', color: 'var(--slate-500)' }}>
                          {item.sourceSheet || 'manual'}{item.sourceRow ? ` · row ${item.sourceRow}` : ''}
                        </td>
                        <td>
                          {canManageGlobal && (
                            <button className="btn btn-secondary btn-sm" onClick={() => openEdit(item)}>
                              <PencilLine size={14} /> Edit
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              )}
            </div>

            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '0.75rem 1rem' }}>
              <span style={{ fontSize: '0.8rem', color: 'var(--slate-500)' }}>Page {page + 1} of {pages}</span>
              <div style={{ display: 'flex', gap: 6 }}>
                <button className="btn btn-secondary btn-sm" disabled={page === 0} onClick={() => setPage((p) => Math.max(p - 1, 0))}>Previous</button>
                <button className="btn btn-secondary btn-sm" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Next</button>
              </div>
            </div>
          </>
        )}

        {tab === 'import' && (
          <div style={{ padding: '1rem', display: 'grid', gap: '1rem' }}>
            <div style={{ border: '1px dashed var(--slate-300)', borderRadius: 12, padding: '1.25rem', textAlign: 'center' }}>
              <FileSpreadsheet size={32} style={{ color: 'var(--primary-600)' }} />
              <h3 style={{ margin: '0.5rem 0 0.25rem' }}>Upload the Master Price List</h3>
              <p style={{ color: 'var(--slate-500)', fontSize: '0.85rem', margin: '0 0 0.75rem' }}>
                Accepts the Fidus .xlsx workbook. Rows are validated first; nothing is written until you commit.
              </p>
              <input ref={fileRef} type="file" accept=".xlsx" onChange={onFile} disabled={importState.busy} />
            </div>

            {importState.fileName && (
              <div className="card" style={{ margin: 0 }}>
                <div className="card-header">
                  <div>
                    <h3 className="card-title">{importState.fileName}</h3>
                    <p className="card-subtitle">
                      {importState.rows.length} billable rows · {importState.sheets.map((s) => `${s.name} (${s.rows})`).join(', ')}
                    </p>
                  </div>
                  <div style={{ display: 'flex', gap: 6 }}>
                    <button className="btn btn-secondary btn-sm" disabled={importState.busy || !importState.rows.length} onClick={() => runImport(true)}>
                      Preview import
                    </button>
                    <button className="btn btn-primary btn-sm" disabled={importState.busy || !importState.rows.length} onClick={() => runImport(false)}>
                      Commit import
                    </button>
                  </div>
                </div>
                {summary && (
                  <div style={{ display: 'flex', gap: '0.5rem', flexWrap: 'wrap', padding: '0 1rem 0.75rem' }}>
                    <Badge variant="info">{summary.received} received</Badge>
                    <Badge variant="success">{summary.accepted} accepted</Badge>
                    <Badge variant="neutral">{summary.inserted ?? 0} new</Badge>
                    <Badge variant="warning">{summary.updated ?? 0} update</Badge>
                    <Badge variant="neutral">{summary.unchanged ?? 0} unchanged</Badge>
                    <Badge variant="warning">{summary.verify ?? 0} verify</Badge>
                    {summary.skipped > 0 && <Badge variant="danger">{summary.skipped} skipped</Badge>}
                  </div>
                )}
                {previewIssues.length > 0 && (
                  <div style={{ maxHeight: 220, overflow: 'auto', padding: '0 1rem 1rem' }}>
                    {previewIssues.slice(0, 100).map((issue, index) => (
                      <div key={index} style={{ display: 'flex', gap: 8, padding: '0.25rem 0', fontSize: '0.8rem', color: issue.severity === 'error' ? 'var(--danger-700)' : 'var(--slate-600)' }}>
                        {issue.severity === 'error' ? <AlertTriangle size={14} /> : <CheckCircle2 size={14} />}
                        <span><strong>{issue.code || issue.sheet}</strong> {issue.message}</span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}
          </div>
        )}

        {tab === 'history' && (
          <div className="table-container">
            <table className="custom-table">
              <thead>
                <tr>
                  <th>When</th>
                  <th>Mode</th>
                  <th>Status</th>
                  <th>File</th>
                  <th>Rows</th>
                  <th>Inserted</th>
                  <th>Updated</th>
                  <th>Skipped</th>
                </tr>
              </thead>
              <tbody>
                {!runs.length && <tr><td colSpan={8} style={{ textAlign: 'center', padding: '1.5rem' }}>No imports recorded yet.</td></tr>}
                {runs.map((run) => (
                  <tr key={run.id}>
                    <td>{run.startedAt ? new Date(run.startedAt).toLocaleString() : '—'}</td>
                    <td><Badge variant={run.mode === 'commit' ? 'success' : 'info'}>{run.mode}</Badge></td>
                    <td>{run.status}</td>
                    <td>{run.sourceFile || '—'}</td>
                    <td>{run.totalRows}</td>
                    <td>{run.inserted}</td>
                    <td>{run.updated}</td>
                    <td>{run.skipped}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {edit && (
        <Modal isOpen title={`Edit ${edit.code}`} onClose={() => setEdit(null)}>
          <form onSubmit={saveItem}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.5rem' }}>
              <label>Code<input className="form-control" value={edit.code} onChange={(event) => setEdit((p) => ({ ...p, code: event.target.value }))} /></label>
              <label>Category
                <select className="form-control" value={edit.categoryCode} onChange={(event) => setEdit((p) => ({ ...p, categoryCode: event.target.value }))}>
                  {(meta.categories || []).map((category) => <option key={category.code} value={category.code}>{category.name}</option>)}
                </select>
              </label>
            </div>
            <label style={{ display: 'block', marginTop: '0.5rem' }}>Name
              <input className="form-control" value={edit.name} onChange={(event) => setEdit((p) => ({ ...p, name: event.target.value }))} />
            </label>
            <label style={{ display: 'block', marginTop: '0.5rem' }}>Unit / pack
              <input className="form-control" value={edit.unit} onChange={(event) => setEdit((p) => ({ ...p, unit: event.target.value }))} />
            </label>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: '0.5rem', marginTop: '0.5rem' }}>
              <label>Unit price<input className="form-control" type="number" min="0" value={edit.unitPrice} onChange={(event) => setEdit((p) => ({ ...p, unitPrice: event.target.value }))} /></label>
              <label>Min<input className="form-control" type="number" min="0" value={edit.priceMin} onChange={(event) => setEdit((p) => ({ ...p, priceMin: event.target.value }))} /></label>
              <label>Max<input className="form-control" type="number" min="0" value={edit.priceMax} onChange={(event) => setEdit((p) => ({ ...p, priceMax: event.target.value }))} /></label>
            </div>
            <label style={{ display: 'block', marginTop: '0.5rem' }}>Price state
              <select className="form-control" value={edit.priceStatus} onChange={(event) => setEdit((p) => ({ ...p, priceStatus: event.target.value }))}>
                <option value="active">Active (billable)</option>
                <option value="verify">Awaiting verification (not billable)</option>
                <option value="inactive">Inactive</option>
              </select>
            </label>
            <label style={{ display: 'block', marginTop: '0.5rem' }}>Reason for change {edit.priceStatus === 'active' ? '(required when changing a price)' : ''}
              <input className="form-control" value={edit.reason} onChange={(event) => setEdit((p) => ({ ...p, reason: event.target.value }))} placeholder="e.g. supplier price update" />
            </label>
            <p style={{ fontSize: '0.78rem', color: 'var(--slate-500)', marginTop: '0.5rem' }}>
              Setting a fixed price and marking the item Active makes it selectable on invoices.
            </p>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEdit(null)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={saving}>{saving ? 'Saving…' : 'Save item'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default CatalogueAdmin;
