import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { catalogueService } from '../../services/api';
import { AlertCircle, Check, ChevronDown, Loader2, Search, X } from 'lucide-react';

const PAGE_SIZE = 20;

const money = (amount, currency = 'UGX') =>
  amount === null || amount === undefined
    ? '—'
    : `${currency} ${Number(amount).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

export const priceLabel = (item) => {
  if (!item) return '—';
  if (item.unitPrice !== null && item.unitPrice !== undefined) return money(item.unitPrice, item.currency);
  if (item.priceMin !== null && item.priceMin !== undefined) {
    return `${money(item.priceMin, item.currency)} – ${money(item.priceMax, item.currency)}`;
  }
  return 'Price pending';
};

const isSelectable = (item) =>
  Boolean(item && item.active && item.priceStatus === 'active' && item.unitPrice !== null && item.unitPrice !== undefined);

export const CatalogueSelect = ({
  label,
  value,
  onChange,
  multiple = false,
  category = '',
  department = '',
  priceStatus = '',
  facilityId = '',
  includeInactive = false,
  showFilters = false,
  placeholder = 'Search the master price list…',
  searchPlaceholder = 'Type a name or item code…',
  required = false,
  disabled = false,
  allowClear = true,
  onSelectItem,
  noResultsText = 'No catalogue items match this search.',
}) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [debounced, setDebounced] = useState('');
  const [options, setOptions] = useState([]);
  const [selectedMap, setSelectedMap] = useState({});
  const [total, setTotal] = useState(0);
  const [page, setPage] = useState(0);
  const [loading, setLoading] = useState(false);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState('');
  const [highlighted, setHighlighted] = useState(0);
  const [meta, setMeta] = useState({ categories: [], departments: [] });
  const [internalCategory, setInternalCategory] = useState('');
  const [internalDepartment, setInternalDepartment] = useState('');

  const containerRef = useRef(null);
  const inputRef = useRef(null);
  const requestRef = useRef(0);

  const selectedIds = useMemo(() => {
    if (multiple) return Array.isArray(value) ? value.filter(Boolean) : [];
    return value ? [value] : [];
  }, [multiple, value]);
  const selectedIdSet = useMemo(() => new Set(selectedIds), [selectedIds]);

  const effectiveCategory = category || internalCategory;
  const effectiveDepartment = department || internalDepartment;

  useEffect(() => {
    const timer = setTimeout(() => setDebounced(query.trim()), 220);
    return () => clearTimeout(timer);
  }, [query]);

  useEffect(() => {
    const handleClickOutside = (event) => {
      if (containerRef.current && !containerRef.current.contains(event.target)) setOpen(false);
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  useEffect(() => {
    if (open && inputRef.current) inputRef.current.focus();
    if (!open) {
      setQuery('');
      setHighlighted(0);
    }
  }, [open]);

  useEffect(() => {
    if (!showFilters || !open || meta.categories.length) return;
    let cancelled = false;
    catalogueService
      .meta()
      .then((res) => {
        if (cancelled) return;
        const data = res?.data || {};
        setMeta({ categories: data.categories || [], departments: data.departments || [] });
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [showFilters, open, meta.categories.length]);

  const fetchPage = useCallback(
    async (nextPage, append) => {
      const requestId = ++requestRef.current;
      if (append) setLoadingMore(true);
      else setLoading(true);
      setError('');
      try {
        const res = await catalogueService.search({
          q: debounced || undefined,
          category: effectiveCategory || undefined,
          department: effectiveDepartment || undefined,
          priceStatus: priceStatus || undefined,
          includeInactive: includeInactive ? 1 : undefined,
          facilityId: facilityId || undefined,
          limit: PAGE_SIZE,
          offset: nextPage * PAGE_SIZE,
        });
        if (requestId !== requestRef.current) return;
        const data = res?.data || {};
        const items = data.items || [];
        setOptions((prev) => {
          if (!append) return items;
          const seen = new Set(prev.map((item) => item.id));
          return [...prev, ...items.filter((item) => !seen.has(item.id))];
        });
        setTotal(Number(data.total || 0));
        setPage(nextPage);
        setHighlighted(0);
      } catch (err) {
        if (requestId !== requestRef.current) return;
        setError(err.message || 'Could not load the price catalogue.');
        if (!append) setOptions([]);
      } finally {
        if (requestId === requestRef.current) {
          setLoading(false);
          setLoadingMore(false);
        }
      }
    },
    [debounced, effectiveCategory, effectiveDepartment, priceStatus, includeInactive, facilityId],
  );

  useEffect(() => {
    if (!open) return;
    fetchPage(0, false);
  }, [open, fetchPage]);

  // Resolve any pre-selected values that are not in the current result page.
  useEffect(() => {
    const missing = selectedIds.filter((id) => !selectedMap[id] && !options.some((item) => item.id === id));
    if (!missing.length) return;
    let cancelled = false;
    Promise.all(
      missing.map((id) =>
        catalogueService
          .get({ id, facilityId: facilityId || undefined })
          .then((res) => res?.data?.item || null)
          .catch(() => null),
      ),
    ).then((items) => {
      if (cancelled) return;
      const found = items.filter(Boolean);
      if (!found.length) return;
      setSelectedMap((prev) => {
        const next = { ...prev };
        found.forEach((item) => {
          next[item.id] = item;
        });
        return next;
      });
    });
    return () => {
      cancelled = true;
    };
  }, [selectedIds, selectedMap, options, facilityId]);

  const displayItems = selectedIds.map((id) => selectedMap[id] || options.find((item) => item.id === id)).filter(Boolean);

  const commit = (item) => {
    if (!item) return;
    if (!isSelectable(item) && !includeInactive) return;
    setSelectedMap((prev) => ({ ...prev, [item.id]: item }));
    onSelectItem?.(item);
    if (multiple) {
      const exists = selectedIdSet.has(item.id);
      const nextIds = exists ? selectedIds.filter((id) => id !== item.id) : [...selectedIds, item.id];
      const nextItems = nextIds.map((id) => (id === item.id ? item : selectedMap[id])).filter(Boolean);
      onChange?.(nextIds, nextItems);
    } else {
      onChange?.(item.id, item);
      setOpen(false);
    }
  };

  const clear = (id) => {
    if (multiple) {
      const nextIds = selectedIds.filter((selected) => selected !== id);
      onChange?.(nextIds, nextIds.map((selected) => selectedMap[selected]).filter(Boolean));
    } else {
      onChange?.('', null);
    }
  };

  const handleKeyDown = (event) => {
    if (event.key === 'Escape') {
      setOpen(false);
      return;
    }
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setOpen(true);
      setHighlighted((index) => Math.min(index + 1, Math.max(options.length - 1, 0)));
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlighted((index) => Math.max(index - 1, 0));
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const item = options[highlighted];
      if (item) commit(item);
    }
  };

  return (
    <div className="catalogue-select" ref={containerRef} style={{ position: 'relative', width: '100%' }}>
      {label && (
        <label className="form-label" style={{ display: 'block', marginBottom: '0.4rem' }}>
          {label} {required && <span style={{ color: 'var(--danger-600)' }}>*</span>}
        </label>
      )}

      <div
        role="combobox"
        aria-expanded={open}
        aria-haspopup="listbox"
        tabIndex={disabled ? -1 : 0}
        className={`catalogue-select-trigger ${open ? 'is-open' : ''} ${disabled ? 'is-disabled' : ''}`}
        onClick={() => !disabled && setOpen((prev) => !prev)}
        onKeyDown={disabled ? undefined : handleKeyDown}
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: '0.5rem',
          padding: '0.6rem 0.75rem',
          minHeight: 44,
          background: disabled ? 'var(--slate-50)' : '#fff',
          border: open ? '1px solid var(--primary-500)' : '1px solid var(--slate-200)',
          borderRadius: 'var(--radius-md)',
          cursor: disabled ? 'not-allowed' : 'pointer',
          boxShadow: open ? '0 0 0 3px rgba(6, 182, 212, 0.16)' : 'var(--shadow-xs)',
        }}
      >
        <div style={{ display: 'flex', flexWrap: 'wrap', gap: '0.3rem', flex: 1, minWidth: 0 }}>
          {displayItems.length ? (
            displayItems.map((item) => (
              <span
                key={item.id}
                style={{
                  display: 'inline-flex',
                  alignItems: 'center',
                  gap: '0.35rem',
                  maxWidth: '100%',
                  padding: '0.2rem 0.45rem',
                  borderRadius: 6,
                  background: 'var(--primary-50)',
                  color: 'var(--primary-700)',
                  fontSize: '0.8rem',
                  fontWeight: 600,
                }}
              >
                <span style={{ overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{item.name}</span>
                <span style={{ color: 'var(--slate-500)', fontWeight: 500 }}>{priceLabel(item)}</span>
                {allowClear && (
                  <button
                    type="button"
                    aria-label={`Remove ${item.name}`}
                    onClick={(event) => {
                      event.stopPropagation();
                      clear(item.id);
                    }}
                    style={{ border: 0, background: 'transparent', color: 'var(--slate-500)', cursor: 'pointer', padding: 0, display: 'flex' }}
                  >
                    <X size={12} />
                  </button>
                )}
              </span>
            ))
          ) : (
            <span style={{ color: 'var(--slate-400)', fontSize: '0.875rem' }}>{placeholder}</span>
          )}
        </div>
        <ChevronDown size={18} color="#64748b" style={{ flexShrink: 0, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s ease' }} />
      </div>

      {open && (
        <div
          className="catalogue-select-menu"
          style={{
            position: 'absolute',
            top: 'calc(100% + 6px)',
            left: 0,
            right: 0,
            background: '#fff',
            borderRadius: 12,
            border: '1px solid var(--slate-200)',
            boxShadow: 'var(--shadow-lg)',
            zIndex: 9999,
            overflow: 'hidden',
          }}
        >
          <div style={{ padding: '0.6rem 0.75rem', borderBottom: '1px solid var(--slate-200)', background: 'var(--slate-50)' }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <Search size={15} color="var(--slate-500)" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(event) => {
                  setQuery(event.target.value);
                  setPage(0);
                }}
                onKeyDown={handleKeyDown}
                placeholder={searchPlaceholder}
                aria-label="Search the catalogue"
                style={{ width: '100%', border: 0, outline: 0, background: 'transparent', fontSize: '0.85rem', color: '#0f172a' }}
              />
              {loading && <Loader2 size={15} className="animate-spin" color="var(--primary-600)" />}
              {query && (
                <button type="button" onClick={() => setQuery('')} aria-label="Clear search" style={{ border: 0, background: 'none', cursor: 'pointer', color: 'var(--slate-400)' }}>
                  <X size={14} />
                </button>
              )}
            </div>

            {showFilters && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.4rem', marginTop: '0.5rem' }}>
                <select
                  className="form-select"
                  value={effectiveCategory}
                  onChange={(event) => {
                    setInternalCategory(event.target.value);
                    setPage(0);
                  }}
                  style={{ fontSize: '0.78rem', padding: '0.35rem 0.5rem' }}
                >
                  <option value="">All categories</option>
                  {meta.categories.map((item) => (
                    <option key={item.code} value={item.code}>
                      {item.name} ({item.activeCount})
                    </option>
                  ))}
                </select>
                <select
                  className="form-select"
                  value={effectiveDepartment}
                  onChange={(event) => {
                    setInternalDepartment(event.target.value);
                    setPage(0);
                  }}
                  style={{ fontSize: '0.78rem', padding: '0.35rem 0.5rem' }}
                >
                  <option value="">All departments</option>
                  {meta.departments.map((item) => (
                    <option key={item.name} value={item.name}>
                      {item.name} ({item.activeCount})
                    </option>
                  ))}
                </select>
              </div>
            )}
          </div>

          <div role="listbox" aria-multiselectable={multiple} style={{ maxHeight: 280, overflowY: 'auto', padding: '0.35rem' }}>
            {loading && !options.length ? (
              <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--slate-500)', fontSize: '0.82rem' }}>
                <Loader2 size={16} className="animate-spin" /> Loading catalogue…
              </div>
            ) : error ? (
              <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--danger-600)', fontSize: '0.82rem' }}>
                <AlertCircle size={16} /> {error}
                <button type="button" className="btn btn-secondary btn-sm" style={{ marginLeft: '0.5rem' }} onClick={() => fetchPage(0, false)}>
                  Retry
                </button>
              </div>
            ) : options.length === 0 ? (
              <div style={{ padding: '1rem', textAlign: 'center', color: 'var(--slate-500)', fontSize: '0.82rem' }}>{noResultsText}</div>
            ) : (
              options.map((item, index) => {
                const selected = selectedIdSet.has(item.id);
                const selectable = isSelectable(item) || includeInactive;
                return (
                  <div
                    key={item.id}
                    role="option"
                    aria-selected={selected}
                    onMouseEnter={() => setHighlighted(index)}
                    onClick={() => selectable && commit(item)}
                    style={{
                      display: 'flex',
                      alignItems: 'flex-start',
                      gap: '0.55rem',
                      padding: '0.55rem 0.65rem',
                      borderRadius: 8,
                      cursor: selectable ? 'pointer' : 'not-allowed',
                      opacity: selectable ? 1 : 0.55,
                      background: index === highlighted ? 'var(--slate-50)' : selected ? 'var(--primary-50)' : 'transparent',
                      marginBottom: 2,
                    }}
                  >
                    <div style={{ flex: 1, minWidth: 0 }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: '0.4rem', flexWrap: 'wrap' }}>
                        <span style={{ fontWeight: 700, fontSize: '0.85rem', color: '#0f172a' }}>{item.name}</span>
                        <span style={{ fontSize: '0.7rem', fontWeight: 700, color: 'var(--slate-500)', background: 'var(--slate-100)', padding: '0.05rem 0.35rem', borderRadius: 4 }}>
                          {item.code}
                        </span>
                        {item.priceStatus !== 'active' && (
                          <span style={{ fontSize: '0.68rem', fontWeight: 700, color: 'var(--warning-700, #b45309)', background: 'var(--warning-50, #fffbeb)', padding: '0.05rem 0.35rem', borderRadius: 4 }}>
                            {item.priceStatus === 'verify' ? 'Verify price' : 'Inactive'}
                          </span>
                        )}
                      </div>
                      <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', marginTop: 2 }}>
                        {item.categoryName}
                        {item.department ? ` • ${item.department}` : ''}
                        {item.unit ? ` • ${item.unit}` : ''}
                      </div>
                      {item.description && item.description !== item.name && (
                        <div style={{ fontSize: '0.72rem', color: 'var(--slate-500)', marginTop: 2 }}>{item.description}</div>
                      )}
                    </div>
                    <div style={{ textAlign: 'right', flexShrink: 0 }}>
                      <div style={{ fontWeight: 800, fontSize: '0.82rem', color: 'var(--primary-700)' }}>{priceLabel(item)}</div>
                      {item.hasOverride && <div style={{ fontSize: '0.65rem', color: 'var(--success-700, #047857)' }}>Facility price</div>}
                    </div>
                    {selected && <Check size={16} color="var(--primary-600)" style={{ flexShrink: 0, marginTop: 2 }} />}
                  </div>
                );
              })
            )}

            {options.length > 0 && options.length < total && (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                style={{ width: '100%', marginTop: '0.35rem' }}
                disabled={loadingMore}
                onClick={() => fetchPage(page + 1, true)}
              >
                {loadingMore ? 'Loading…' : `Load more (${options.length} of ${total})`}
              </button>
            )}
          </div>

          <div style={{ padding: '0.4rem 0.75rem', borderTop: '1px solid var(--slate-200)', background: 'var(--slate-50)', fontSize: '0.68rem', color: 'var(--slate-500)' }}>
            Global master price list • {total.toLocaleString()} item{total === 1 ? '' : 's'}
          </div>
        </div>
      )}
    </div>
  );
};

export default CatalogueSelect;
