import React, { useEffect, useMemo, useState } from 'react';
import { useToast } from '../../context/ToastContext';
import { accommodationService, bedService } from '../../services/api';
import { Modal } from '../../components/common/Modal';
import { StatCard } from '../../components/common/StatCard';
import { Package, BedDouble, Building2, DoorOpen, RefreshCw, Pencil, Plus } from 'lucide-react';

const money = (amount, currency = 'UGX') =>
  `${currency} ${Number(amount || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

const emptyPackage = {
  id: '',
  code: '',
  name: '',
  description: '',
  nightlyRate: 0,
  currency: 'UGX',
  maxOccupancy: 1,
  includedServices: '',
  effectiveFrom: new Date().toISOString().slice(0, 10),
  active: true,
};

/**
 * Administrator configuration for accommodation packages, wards, rooms and
 * default bed assignment. Prices are stored in D1 and never hardcoded in the
 * billing path.
 */
export const AccommodationSettings = () => {
  const toast = useToast();
  const [packages, setPackages] = useState([]);
  const [wards, setWards] = useState([]);
  const [admissions, setAdmissions] = useState([]);
  const [beds, setBeds] = useState([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  // undefined = modal closed, null = creating, object = editing
  const [editing, setEditing] = useState(undefined);
  const [packageForm, setPackageForm] = useState(emptyPackage);

  const [wardForm, setWardForm] = useState({ name: '', code: '', category: '', floor: '' });
  const [roomForm, setRoomForm] = useState({ wardId: '', roomNumber: '', roomType: '', floor: '' });
  const [bedForm, setBedForm] = useState({ bedId: '', wardId: '', roomId: '', packageId: '' });

  const load = async () => {
    try {
      setLoading(true);
      const [pkgRes, wardRes, admRes, bedRes] = await Promise.all([
        accommodationService.packages(),
        accommodationService.wards(),
        accommodationService.admissions({ active: 1 }),
        bedService.getAll(),
      ]);
      setPackages(pkgRes?.data?.items || []);
      setWards(wardRes?.data?.items || []);
      setAdmissions(admRes?.data?.items || []);
      setBeds(bedRes?.data?.items || []);
    } catch (err) {
      toast.error(err.message || 'Could not load accommodation configuration.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const wardOptions = useMemo(() => wards.map((w) => ({ id: w.id, name: w.name, rooms: w.rooms || [] })), [wards]);
  const roomOptions = useMemo(
    () => wardOptions.find((w) => w.id === bedForm.wardId)?.rooms || [],
    [wardOptions, bedForm.wardId],
  );
  const roomFormWard = useMemo(
    () => wardOptions.find((w) => w.id === roomForm.wardId)?.rooms || [],
    [wardOptions, roomForm.wardId],
  );
  const totalRooms = useMemo(
    () => wards.reduce((sum, w) => sum + (w.rooms?.length || 0), 0),
    [wards],
  );

  const openCreate = () => {
    setEditing(null);
    setPackageForm(emptyPackage);
  };

  const openEdit = (pkg) => {
    setEditing(pkg);
    setPackageForm({
      id: pkg.id,
      code: pkg.code,
      name: pkg.name,
      description: pkg.description || '',
      nightlyRate: pkg.nightlyRate,
      currency: pkg.currency || 'UGX',
      maxOccupancy: pkg.maxOccupancy || 1,
      includedServices: (pkg.includedServices || []).join('\n'),
      effectiveFrom: pkg.effectiveFrom ? String(pkg.effectiveFrom).slice(0, 10) : new Date().toISOString().slice(0, 10),
      active: pkg.active,
    });
  };

  const savePackage = async (event) => {
    event.preventDefault();
    if (!packageForm.name.trim() || !packageForm.code.trim()) {
      toast.warning('Package name and code are required.');
      return;
    }
    try {
      setBusy(true);
      await accommodationService.savePackage({
        ...packageForm,
        nightlyRate: Number(packageForm.nightlyRate) || 0,
        maxOccupancy: Number(packageForm.maxOccupancy) || 1,
      });
      toast.success(editing ? 'Package updated.' : 'Package created.');
      setEditing(undefined);
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not save the package.');
    } finally {
      setBusy(false);
    }
  };

  const createWard = async (event) => {
    event.preventDefault();
    if (!wardForm.name.trim()) {
      toast.warning('Enter the ward name.');
      return;
    }
    try {
      setBusy(true);
      await accommodationService.createWard(wardForm);
      toast.success('Ward saved.');
      setWardForm({ name: '', code: '', category: '', floor: '' });
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not create the ward.');
    } finally {
      setBusy(false);
    }
  };

  const createRoom = async (event) => {
    event.preventDefault();
    if (!roomForm.wardId || !roomForm.roomNumber.trim()) {
      toast.warning('Select a ward and enter a room number.');
      return;
    }
    try {
      setBusy(true);
      await accommodationService.createRoom(roomForm);
      toast.success('Room saved.');
      setRoomForm({ wardId: roomForm.wardId, roomNumber: '', roomType: '', floor: '' });
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not create the room.');
    } finally {
      setBusy(false);
    }
  };

  const assignBed = async (event) => {
    event.preventDefault();
    if (!bedForm.bedId) {
      toast.warning('Select a bed to assign.');
      return;
    }
    try {
      setBusy(true);
      await accommodationService.assignBed(bedForm);
      toast.success('Bed assignment saved.');
      setBedForm({ bedId: '', wardId: '', roomId: '', packageId: '' });
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not assign the bed.');
    } finally {
      setBusy(false);
    }
  };

  const activePackages = packages.filter((p) => p.active).length;

  return (
    <div>
      <section className="portal-hero">
        <div className="portal-hero-main">
          <div>
            <div className="portal-hero-meta">
              <span className="portal-status-pill">System configuration</span>
              <span>Accommodation</span>
            </div>
            <h1 className="portal-hero-title">Accommodation &amp; Rooms</h1>
            <p className="portal-hero-sub">
              Configure nightly packages, wards, rooms and bed assignments. Charges are calculated per billable night.
            </p>
          </div>
        </div>
        <div className="portal-hero-actions">
          <button className="btn btn-secondary" onClick={load} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </section>

      <div className="stats-grid">
        <StatCard label="Packages" value={packages.length} subtext={`${activePackages} active`} icon={Package} color="teal" />
        <StatCard label="Wards" value={wards.length} subtext="Configured" icon={Building2} color="indigo" />
        <StatCard label="Rooms" value={totalRooms} subtext="Across wards" icon={DoorOpen} color="emerald" />
        <StatCard label="Inpatients" value={admissions.length} subtext="Active admissions" icon={BedDouble} color="rose" />
      </div>

      {/* Packages ---------------------------------------------------------- */}
      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <div className="card-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <div>
            <h2 className="card-title">Accommodation packages</h2>
            <p className="card-subtitle">Nightly rates and included services. Changes apply to future admissions only.</p>
          </div>
          <button className="btn btn-primary btn-sm" onClick={openCreate}>
            <Plus size={14} /> New package
          </button>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Package</th>
                <th>Code</th>
                <th>Nightly rate</th>
                <th>Max occupants</th>
                <th>Status</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {packages.map((pkg) => (
                <tr key={pkg.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{pkg.name}</div>
                    <div className="text-muted-sm">{pkg.includedServices?.length || 0} included service(s)</div>
                  </td>
                  <td><code>{pkg.code}</code></td>
                  <td style={{ fontWeight: 700 }}>{money(pkg.nightlyRate, pkg.currency)}</td>
                  <td>{pkg.maxOccupancy}</td>
                  <td>{pkg.active ? 'Active' : 'Inactive'}</td>
                  <td style={{ textAlign: 'right' }}>
                    <button className="btn btn-secondary btn-sm" onClick={() => openEdit(pkg)}>
                      <Pencil size={13} /> Edit
                    </button>
                  </td>
                </tr>
              ))}
              {!loading && packages.length === 0 && (
                <tr>
                  <td colSpan={6} className="text-muted-sm" style={{ padding: '1rem' }}>
                    No packages yet. Apply migration 006 or create one above.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Wards / rooms ----------------------------------------------------- */}
      <div className="card" style={{ marginBottom: '1.25rem' }}>
        <div className="card-header">
          <div>
            <h2 className="card-title">Wards &amp; rooms</h2>
            <p className="card-subtitle">A bed belongs to one room; rooms belong to a ward.</p>
          </div>
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(250px, 1fr))', gap: '0.75rem', padding: '0 1rem 1rem' }}>
          {wards.map((ward) => (
            <div key={ward.id} className="card" style={{ padding: '0.85rem', boxShadow: 'none', border: '1px solid var(--slate-200)' }}>
              <div style={{ fontWeight: 700 }}>{ward.name}</div>
              <div className="text-muted-sm">
                {ward.category || 'Ward'} · {ward.floor || '—'} · {ward.rooms?.length || 0} room(s)
              </div>
              <div style={{ marginTop: '0.4rem', display: 'flex', flexWrap: 'wrap', gap: 4 }}>
                {(ward.rooms || []).map((room) => (
                  <span key={room.id} className="badge" style={{ fontSize: '0.7rem' }} title={`${room.beds?.length || 0} bed(s)`}>
                    {room.roomNumber} ({room.beds?.length || 0})
                  </span>
                ))}
              </div>
            </div>
          ))}
          {!loading && wards.length === 0 && <div className="text-muted-sm">No wards configured.</div>}
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(280px, 1fr))', gap: '1rem', padding: '0 1rem 1rem' }}>
          <form onSubmit={createWard} className="card" style={{ padding: '0.85rem', boxShadow: 'none' }}>
            <h3 className="card-title" style={{ fontSize: '0.95rem' }}>Add / update ward</h3>
            <input className="form-control" placeholder="Ward name" value={wardForm.name} onChange={(e) => setWardForm({ ...wardForm, name: e.target.value })} />
            <input className="form-control" placeholder="Code (optional)" value={wardForm.code} onChange={(e) => setWardForm({ ...wardForm, code: e.target.value })} style={{ marginTop: 6 }} />
            <input className="form-control" placeholder="Category" value={wardForm.category} onChange={(e) => setWardForm({ ...wardForm, category: e.target.value })} style={{ marginTop: 6 }} />
            <input className="form-control" placeholder="Floor" value={wardForm.floor} onChange={(e) => setWardForm({ ...wardForm, floor: e.target.value })} style={{ marginTop: 6 }} />
            <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} disabled={busy}>Save ward</button>
          </form>

          <form onSubmit={createRoom} className="card" style={{ padding: '0.85rem', boxShadow: 'none' }}>
            <h3 className="card-title" style={{ fontSize: '0.95rem' }}>Add room</h3>
            <select className="form-control" value={roomForm.wardId} onChange={(e) => setRoomForm({ ...roomForm, wardId: e.target.value })}>
              <option value="">— Select ward —</option>
              {wardOptions.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <input className="form-control" placeholder="Room number" value={roomForm.roomNumber} onChange={(e) => setRoomForm({ ...roomForm, roomNumber: e.target.value })} style={{ marginTop: 6 }} />
            <input className="form-control" placeholder="Room type" value={roomForm.roomType} onChange={(e) => setRoomForm({ ...roomForm, roomType: e.target.value })} style={{ marginTop: 6 }} />
            <input className="form-control" placeholder="Floor" value={roomForm.floor} onChange={(e) => setRoomForm({ ...roomForm, floor: e.target.value })} style={{ marginTop: 6 }} />
            <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} disabled={busy}>Save room</button>
            {roomFormWard.length > 0 && (
              <div className="text-muted-sm" style={{ marginTop: 6 }}>
                Existing: {roomFormWard.map((r) => r.roomNumber).join(', ')}
              </div>
            )}
          </form>

          <form onSubmit={assignBed} className="card" style={{ padding: '0.85rem', boxShadow: 'none' }}>
            <h3 className="card-title" style={{ fontSize: '0.95rem' }}>Assign bed to room</h3>
            <select className="form-control" value={bedForm.bedId} onChange={(e) => setBedForm({ ...bedForm, bedId: e.target.value })}>
              <option value="">— Select bed —</option>
              {beds.map((bed) => (
                <option key={bed.id} value={bed.id}>{bed.bedNumber} · {bed.wardType}</option>
              ))}
            </select>
            <select className="form-control" value={bedForm.wardId} onChange={(e) => setBedForm({ ...bedForm, wardId: e.target.value, roomId: '' })} style={{ marginTop: 6 }}>
              <option value="">— Select ward —</option>
              {wardOptions.map((w) => <option key={w.id} value={w.id}>{w.name}</option>)}
            </select>
            <select className="form-control" value={bedForm.roomId} onChange={(e) => setBedForm({ ...bedForm, roomId: e.target.value })} style={{ marginTop: 6 }}>
              <option value="">— Select room —</option>
              {roomOptions.map((r) => <option key={r.id} value={r.id}>{r.roomNumber}</option>)}
            </select>
            <select className="form-control" value={bedForm.packageId} onChange={(e) => setBedForm({ ...bedForm, packageId: e.target.value })} style={{ marginTop: 6 }}>
              <option value="">— Default package (optional) —</option>
              {packages.filter((p) => p.active).map((p) => (
                <option key={p.id} value={p.id}>{p.name} — {money(p.nightlyRate, p.currency)}</option>
              ))}
            </select>
            <button className="btn btn-primary btn-sm" style={{ marginTop: 8 }} disabled={busy}>Save assignment</button>
          </form>
        </div>
      </div>

      {/* Active admissions ------------------------------------------------- */}
      <div className="card">
        <div className="card-header">
          <div>
            <h2 className="card-title">Active admissions</h2>
            <p className="card-subtitle">Package and rate are frozen when the patient is admitted.</p>
          </div>
        </div>
        <div style={{ overflowX: 'auto' }}>
          <table className="data-table" style={{ width: '100%' }}>
            <thead>
              <tr>
                <th>Patient</th>
                <th>Bed</th>
                <th>Package</th>
                <th>Nightly rate</th>
                <th>Admitted</th>
                <th>Expected discharge</th>
                <th>Invoice</th>
              </tr>
            </thead>
            <tbody>
              {admissions.map((adm) => (
                <tr key={adm.id}>
                  <td>
                    <div style={{ fontWeight: 700 }}>{adm.patientName}</div>
                    <div className="text-muted-sm">{adm.patientNumber || '—'}</div>
                  </td>
                  <td>{adm.bedNumber || '—'}<div className="text-muted-sm">{adm.wardType || ''}</div></td>
                  <td>{adm.packageName || <span className="text-muted-sm">None</span>}</td>
                  <td>{adm.packageName ? money(adm.nightlyRate, adm.currency) : '—'}</td>
                  <td className="text-muted-sm">{adm.admittedAt ? new Date(adm.admittedAt).toLocaleString() : '—'}</td>
                  <td className="text-muted-sm">{adm.expectedDischargeAt ? new Date(adm.expectedDischargeAt).toLocaleString() : '—'}</td>
                  <td className="text-muted-sm">{adm.invoiceId ? 'Issued' : '—'}</td>
                </tr>
              ))}
              {!loading && admissions.length === 0 && (
                <tr>
                  <td colSpan={7} className="text-muted-sm" style={{ padding: '1rem' }}>No active admissions.</td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>

      {editing !== undefined && (
        <Modal
          isOpen
          onClose={() => setEditing(undefined)}
          title={editing ? `Edit ${editing.name}` : 'New accommodation package'}
          maxWidth="640px"
        >
          <form onSubmit={savePackage}>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem' }}>
              <label>
                Name
                <input className="form-control" value={packageForm.name} onChange={(e) => setPackageForm({ ...packageForm, name: e.target.value })} required />
              </label>
              <label>
                Code
                <input className="form-control" value={packageForm.code} onChange={(e) => setPackageForm({ ...packageForm, code: e.target.value })} required />
              </label>
              <label>
                Nightly rate (UGX)
                <input type="number" min="0" className="form-control" value={packageForm.nightlyRate} onChange={(e) => setPackageForm({ ...packageForm, nightlyRate: e.target.value })} required />
              </label>
              <label>
                Max occupants
                <input type="number" min="1" className="form-control" value={packageForm.maxOccupancy} onChange={(e) => setPackageForm({ ...packageForm, maxOccupancy: e.target.value })} />
              </label>
              <label>
                Currency
                <input className="form-control" value={packageForm.currency} onChange={(e) => setPackageForm({ ...packageForm, currency: e.target.value })} />
              </label>
              <label>
                Effective from
                <input type="date" className="form-control" value={packageForm.effectiveFrom} onChange={(e) => setPackageForm({ ...packageForm, effectiveFrom: e.target.value })} />
              </label>
            </div>
            <label style={{ display: 'block', marginTop: '0.75rem' }}>
              Description
              <textarea className="form-control" rows={2} value={packageForm.description} onChange={(e) => setPackageForm({ ...packageForm, description: e.target.value })} />
            </label>
            <label style={{ display: 'block', marginTop: '0.75rem' }}>
              Included services (one per line)
              <textarea className="form-control" rows={6} value={packageForm.includedServices} onChange={(e) => setPackageForm({ ...packageForm, includedServices: e.target.value })} />
            </label>
            <label style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: '0.75rem' }}>
              <input type="checkbox" checked={!!packageForm.active} onChange={(e) => setPackageForm({ ...packageForm, active: e.target.checked })} />
              Active (available for new admissions)
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setEditing(undefined)}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Saving…' : 'Save package'}</button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};

export default AccommodationSettings;
