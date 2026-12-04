import React, { useEffect, useMemo, useState } from 'react';
import { useToast } from '../context/ToastContext';
import { accommodationService, bedService, workflowService } from '../services/api';
import { StatusBadge } from '../components/common/Badge';
import { StatCard } from '../components/common/StatCard';
import { Modal } from '../components/common/Modal';
import {
  BedDouble,
  CheckCircle2,
  Activity,
  Clock,
  RefreshCw,
  UserCheck,
  Stethoscope,
  Package,
  CalendarClock,
  Receipt,
} from 'lucide-react';

const FALLBACK_WARDS = ['ICU', 'Emergency Room', 'General Ward', 'Private Deluxe'];

const money = (amount, currency = 'UGX') =>
  `${currency} ${Number(amount || 0).toLocaleString(undefined, { maximumFractionDigits: 0 })}`;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Client-side preview of the server's billable-nights rule (ceil, min 1). */
const billableNights = (admittedAt, dischargedAt) => {
  const start = admittedAt ? new Date(admittedAt) : null;
  const end = dischargedAt ? new Date(dischargedAt) : new Date();
  if (!start || Number.isNaN(start.getTime()) || Number.isNaN(end.getTime())) return 1;
  const elapsed = end.getTime() - start.getTime();
  if (elapsed <= 0) return 1;
  return Math.max(1, Math.ceil(elapsed / DAY_MS));
};

const toLocalInput = (value) => {
  const d = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(d.getTime())) return '';
  const local = new Date(d.getTime() - d.getTimezoneOffset() * 60000);
  return local.toISOString().slice(0, 16);
};

/**
 * Inpatient wards and beds.
 *
 * Every value on this page comes from /api/beds and /api/accommodation/*.
 * Admissions require a registered patient account, an accommodation package is
 * snapshotted at admission, and discharge bills the actual number of nights.
 */
export const WardsAndBeds = () => {
  const toast = useToast();
  const [beds, setBeds] = useState([]);
  const [stats, setStats] = useState(null);
  const [packages, setPackages] = useState([]);
  const [loading, setLoading] = useState(true);
  const [wardFilter, setWardFilter] = useState('');
  const [patients, setPatients] = useState([]);
  const [busy, setBusy] = useState(false);

  const [admissionBed, setAdmissionBed] = useState(null);
  const [patientId, setPatientId] = useState('');
  const [notes, setNotes] = useState('');
  const [packageId, setPackageId] = useState('');
  const [expectedDischargeAt, setExpectedDischargeAt] = useState('');

  const [dischargeFor, setDischargeFor] = useState(null);
  const [dischargeAt, setDischargeAt] = useState('');
  const [dischargeNotes, setDischargeNotes] = useState('');

  const load = async () => {
    try {
      setLoading(true);
      const [bedRes, statRes, pkgRes] = await Promise.all([
        bedService.getAll(),
        bedService.getStats(),
        accommodationService.packages({ active: 1 }),
      ]);
      setBeds(bedRes?.data?.items || []);
      setStats(statRes?.data || null);
      setPackages(pkgRes?.data?.items || []);
    } catch (err) {
      toast.error(err.message || 'Failed to load beds.');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const openAdmission = async (bed) => {
    setAdmissionBed(bed);
    setPatientId('');
    setNotes('');
    setPackageId('');
    const defaultDischarge = new Date(Date.now() + DAY_MS);
    defaultDischarge.setHours(10, 0, 0, 0);
    setExpectedDischargeAt(toLocalInput(defaultDischarge));
    if (!patients.length) {
      try {
        const res = await workflowService.listPatients();
        setPatients(res?.data?.items || []);
      } catch (err) {
        toast.error(err.message || 'Could not load the patient directory.');
      }
    }
  };

  const selectedPackage = useMemo(
    () => packages.find((pkg) => pkg.id === packageId) || null,
    [packages, packageId],
  );

  const admissionPreview = useMemo(() => {
    const nights = expectedDischargeAt
      ? billableNights(new Date(), new Date(expectedDischargeAt))
      : 1;
    const rate = selectedPackage?.nightlyRate ?? admissionBed?.dailyRate ?? 0;
    return { nights, rate, total: rate * nights, currency: selectedPackage?.currency || 'UGX' };
  }, [expectedDischargeAt, selectedPackage, admissionBed]);

  const admit = async (event) => {
    event.preventDefault();
    if (!patientId) {
      toast.warning('Select the registered patient being admitted.');
      return;
    }
    try {
      setBusy(true);
      const res = await bedService.allocate({
        bedId: admissionBed.id,
        patientUserId: patientId,
        notes,
        packageId: packageId || undefined,
        expectedDischargeAt: expectedDischargeAt ? new Date(expectedDischargeAt).toISOString() : undefined,
      });
      const acc = res?.data?.accommodation;
      toast.success(
        acc
          ? `Patient admitted to ${admissionBed.bedNumber} on ${acc.packageName} (${money(acc.nightlyRate, acc.currency)}/night).`
          : `Patient admitted to ${admissionBed.bedNumber}.`,
      );
      setAdmissionBed(null);
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not admit the patient.');
    } finally {
      setBusy(false);
    }
  };

  const openDischarge = (bed) => {
    setDischargeFor(bed);
    setDischargeAt(toLocalInput(new Date()));
    setDischargeNotes('');
  };

  const dischargePreview = useMemo(() => {
    if (!dischargeFor) return null;
    const acc = dischargeFor.accommodation;
    const rate = acc?.nightlyRate ?? dischargeFor.dailyRate ?? 0;
    const nights = billableNights(dischargeFor.admittedAt, dischargeAt ? new Date(dischargeAt) : new Date());
    return {
      packageName: acc?.packageName || null,
      rate,
      nights,
      total: rate * nights,
      currency: acc?.currency || dischargeFor.currency || 'UGX',
    };
  }, [dischargeFor, dischargeAt]);

  const discharge = async (event) => {
    event.preventDefault();
    try {
      setBusy(true);
      const res = await bedService.discharge({
        bedId: dischargeFor.id,
        dischargedAt: dischargeAt ? new Date(dischargeAt).toISOString() : undefined,
        notes: dischargeNotes,
      });
      const charge = res?.data?.charge;
      if (charge?.invoiceNumber) {
        toast.success(
          `${dischargeFor.bedNumber} released. ${charge.invoiceNumber}: ${money(charge.total, charge.currency)} for ${charge.nights} night(s).`,
        );
      } else {
        toast.success(`${dischargeFor.bedNumber} released.`);
      }
      setDischargeFor(null);
      await load();
    } catch (err) {
      toast.error(err.message || 'Could not discharge the patient.');
    } finally {
      setBusy(false);
    }
  };

  const wardTypes = useMemo(() => {
    const unique = Array.from(new Set(beds.map((bed) => bed.wardType).filter(Boolean)));
    return unique.length ? unique : FALLBACK_WARDS;
  }, [beds]);

  const visibleBeds = useMemo(
    () => (wardFilter ? beds.filter((bed) => bed.wardType === wardFilter) : beds),
    [beds, wardFilter],
  );

  const grouped = useMemo(() => {
    const acc = {};
    for (const bed of visibleBeds) {
      if (!acc[bed.wardType]) acc[bed.wardType] = [];
      acc[bed.wardType].push(bed);
    }
    return acc;
  }, [visibleBeds]);

  return (
    <div>
      <section className="portal-hero">
        <div className="portal-hero-main">
          <div>
            <div className="portal-hero-meta">
              <span className="portal-status-pill">Inpatient care</span>
              <span>Wards, beds &amp; accommodation</span>
            </div>
            <h1 className="portal-hero-title">Wards &amp; Beds</h1>
            <p className="portal-hero-sub">Live occupancy, admissions, package rates and nights-based discharge billing.</p>
          </div>
        </div>
        <div className="portal-hero-actions">
          <button className="btn btn-secondary" onClick={load} disabled={loading}>
            <RefreshCw size={15} /> Refresh
          </button>
        </div>
      </section>

      <div className="stats-grid">
        <StatCard label="Total beds" value={stats?.totalBeds ?? '—'} subtext="Facility inventory" icon={BedDouble} color="teal" />
        <StatCard label="Available" value={stats?.availableBeds ?? '—'} subtext="Ready for admission" icon={CheckCircle2} color="emerald" />
        <StatCard label="Occupied" value={stats?.occupiedBeds ?? '—'} subtext={`${stats?.occupancyRate ?? 0}% occupancy`} icon={Activity} color="rose" />
        <StatCard label="Cleaning / maintenance" value={stats?.maintenanceBeds ?? '—'} subtext="Not assignable" icon={Clock} color="amber" />
      </div>

      {packages.length > 0 && (
        <div className="card" style={{ marginBottom: '1rem' }}>
          <div className="card-header">
            <div>
              <h2 className="card-title">Accommodation packages</h2>
              <p className="card-subtitle">Rates are configured in System Administration and frozen per admission.</p>
            </div>
          </div>
          <div
            style={{
              display: 'grid',
              gridTemplateColumns: 'repeat(auto-fit, minmax(220px, 1fr))',
              gap: '0.75rem',
              padding: '0 1rem 1rem',
            }}
          >
            {packages.map((pkg) => (
              <div key={pkg.id} className="card" style={{ padding: '0.85rem', boxShadow: 'none', border: '1px solid var(--slate-200)' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontWeight: 700 }}>
                  <Package size={15} /> {pkg.name}
                </div>
                <div style={{ fontSize: '1.05rem', fontWeight: 800, marginTop: 4 }}>
                  {money(pkg.nightlyRate, pkg.currency)} <span style={{ fontSize: '0.75rem', fontWeight: 500 }}>/ night</span>
                </div>
                <div className="text-muted-sm" style={{ marginTop: 4 }}>
                  {pkg.includedServices?.length || 0} included service(s) · max {pkg.maxOccupancy} occupant(s)
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      <div className="filter-bar" style={{ gap: '0.5rem', flexWrap: 'wrap' }}>
        <button className={`btn ${wardFilter === '' ? 'btn-primary' : 'btn-secondary'} btn-sm`} onClick={() => setWardFilter('')}>
          All wards
        </button>
        {wardTypes.map((ward) => (
          <button
            key={ward}
            className={`btn ${wardFilter === ward ? 'btn-primary' : 'btn-secondary'} btn-sm`}
            onClick={() => setWardFilter(ward)}
          >
            {ward}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="empty-state">
          <div className="app-loading-spinner" style={{ margin: '0 auto 0.75rem auto' }} />
          <p>Loading beds…</p>
        </div>
      ) : visibleBeds.length === 0 ? (
        <div className="card empty-state">
          No beds found for this ward. Apply migration 005 to seed the ward layout.
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: '1.25rem' }}>
          {Object.entries(grouped).map(([ward, wardBeds]) => (
            <div key={ward} className="card">
              <div className="card-header">
                <div>
                  <h2 className="card-title">{ward}</h2>
                  <p className="card-subtitle">
                    {wardBeds.filter((bed) => bed.status === 'available').length} available ·{' '}
                    {wardBeds.filter((bed) => bed.status === 'occupied').length} occupied
                  </p>
                </div>
              </div>
              <div className="bed-grid" style={{ padding: '0 1rem 1rem' }}>
                {wardBeds.map((bed) => {
                  const acc = bed.accommodation;
                  const stayNights = acc ? billableNights(bed.admittedAt, new Date()) : null;
                  return (
                    <div key={bed.id} className={`bed-card ${bed.status}`}>
                      <div className="bed-card-header">
                        <span className="bed-number">
                          <BedDouble size={16} /> {bed.bedNumber}
                        </span>
                        <StatusBadge status={bed.status} />
                      </div>
                      <div className="bed-meta">
                        {bed.floor || ward} · Room {bed.roomNumber || '—'}
                      </div>
                      <div className="bed-rate">
                        {acc ? `${money(acc.nightlyRate, acc.currency)} / night · ${acc.packageName}` : `${money(bed.dailyRate, bed.currency)} / day`}
                      </div>

                      {acc && (
                        <div className="text-muted-sm" style={{ marginTop: 4, display: 'flex', gap: 6, alignItems: 'center' }}>
                          <CalendarClock size={12} />
                          {acc.expectedDischargeAt
                            ? `Expected ${new Date(acc.expectedDischargeAt).toLocaleDateString()}`
                            : 'Expected discharge not set'}
                          {stayNights ? ` · ${stayNights} night(s)` : ''}
                          {acc.total != null ? ` · billed ${money(acc.total, acc.currency)}` : ''}
                        </div>
                      )}

                      {bed.patient ? (
                        <div className="bed-patient-info">
                          <div style={{ fontWeight: 700 }}>{bed.patient.name}</div>
                          <div className="text-muted-sm">
                            <strong>{bed.patient.patientNumber || '—'}</strong>
                            {bed.patient.phone ? ` · ${bed.patient.phone}` : ''}
                          </div>
                          {bed.clinician && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--primary-700)', marginTop: 4 }}>
                              <Stethoscope size={11} /> {bed.clinician.name}
                            </div>
                          )}
                          <div className="text-muted-sm" style={{ marginTop: 4 }}>
                            Admitted {bed.admittedAt ? new Date(bed.admittedAt).toLocaleString() : '—'}
                          </div>
                          {bed.notes && (
                            <div style={{ fontSize: '0.75rem', color: 'var(--slate-600)', marginTop: 4, fontStyle: 'italic' }}>
                              {bed.notes}
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className={`bed-status-note ${bed.status}`}>
                          {bed.status === 'available' ? 'Ready for admission' : 'Cleaning / maintenance'}
                        </div>
                      )}

                      <div style={{ marginTop: 'auto', paddingTop: '0.5rem' }}>
                        {bed.status === 'available' ? (
                          <button className="btn btn-primary btn-sm" style={{ width: '100%', justifyContent: 'center' }} onClick={() => openAdmission(bed)}>
                            <UserCheck size={14} /> Admit patient
                          </button>
                        ) : bed.status === 'occupied' ? (
                          <button className="btn btn-danger-soft btn-sm" style={{ width: '100%', justifyContent: 'center' }} disabled={busy} onClick={() => openDischarge(bed)}>
                            Discharge
                          </button>
                        ) : null}
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {admissionBed && (
        <Modal isOpen title={`Admit patient to ${admissionBed.bedNumber}`} onClose={() => setAdmissionBed(null)} maxWidth="660px">
          <form onSubmit={admit}>
            <label style={{ display: 'block' }}>
              Registered patient
              <select className="form-control" required value={patientId} onChange={(event) => setPatientId(event.target.value)}>
                <option value="">— Select patient —</option>
                {patients.map((patient) => (
                  <option key={patient.id} value={patient.id}>
                    {patient.name} ({patient.patient_number || patient.email})
                  </option>
                ))}
              </select>
            </label>

            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '0.75rem', marginTop: '0.75rem' }}>
              <label style={{ display: 'block' }}>
                Accommodation package
                <select className="form-control" value={packageId} onChange={(event) => setPackageId(event.target.value)}>
                  <option value="">No package (bed daily rate)</option>
                  {packages.map((pkg) => (
                    <option key={pkg.id} value={pkg.id}>
                      {pkg.name} — {money(pkg.nightlyRate, pkg.currency)}/night
                    </option>
                  ))}
                </select>
              </label>
              <label style={{ display: 'block' }}>
                Expected discharge
                <input
                  type="datetime-local"
                  className="form-control"
                  value={expectedDischargeAt}
                  onChange={(event) => setExpectedDischargeAt(event.target.value)}
                />
              </label>
            </div>

            {selectedPackage && (
              <div style={{ marginTop: '0.75rem', padding: '0.65rem 0.75rem', background: 'var(--slate-50)', borderRadius: 8 }}>
                <div style={{ fontWeight: 700, fontSize: '0.85rem' }}>Included in {selectedPackage.name}</div>
                <ul style={{ margin: '0.35rem 0 0 1rem', padding: 0, fontSize: '0.78rem', color: 'var(--slate-600)' }}>
                  {(selectedPackage.includedServices || []).map((item) => (
                    <li key={item}>{item}</li>
                  ))}
                </ul>
              </div>
            )}

            <div style={{ marginTop: '0.75rem', padding: '0.65rem 0.75rem', background: 'var(--primary-50, #eff6ff)', borderRadius: 8, fontSize: '0.85rem' }}>
              <Receipt size={13} /> {admissionPreview.nights} night(s) × {money(admissionPreview.rate, admissionPreview.currency)} ={' '}
              <strong>{money(admissionPreview.total, admissionPreview.currency)}</strong> estimated
            </div>

            <label style={{ display: 'block', marginTop: '0.75rem' }}>
              Admission notes
              <textarea
                className="form-control"
                rows={3}
                value={notes}
                onChange={(event) => setNotes(event.target.value)}
                placeholder="Reason for admission, observations, care instructions…"
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setAdmissionBed(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-primary" disabled={busy}>
                {busy ? 'Admitting…' : 'Confirm admission'}
              </button>
            </div>
          </form>
        </Modal>
      )}

      {dischargeFor && dischargePreview && (
        <Modal isOpen title={`Discharge ${dischargeFor.bedNumber}`} onClose={() => setDischargeFor(null)} maxWidth="560px">
          <form onSubmit={discharge}>
            <div style={{ fontSize: '0.85rem', marginBottom: '0.75rem' }}>
              <strong>{dischargeFor.patient?.name || 'Patient'}</strong>
              <div className="text-muted-sm">
                Admitted {dischargeFor.admittedAt ? new Date(dischargeFor.admittedAt).toLocaleString() : '—'}
              </div>
            </div>
            <label style={{ display: 'block' }}>
              Discharge date &amp; time
              <input
                type="datetime-local"
                className="form-control"
                value={dischargeAt}
                onChange={(event) => setDischargeAt(event.target.value)}
              />
            </label>
            <div style={{ marginTop: '0.75rem', padding: '0.65rem 0.75rem', background: 'var(--slate-50)', borderRadius: 8, fontSize: '0.85rem' }}>
              {dischargePreview.packageName ? (
                <>
                  {dischargePreview.packageName}: {dischargePreview.nights} night(s) ×{' '}
                  {money(dischargePreview.rate, dischargePreview.currency)} ={' '}
                  <strong>{money(dischargePreview.total, dischargePreview.currency)}</strong>
                  <div className="text-muted-sm">An invoice is generated automatically on discharge.</div>
                </>
              ) : (
                <>No accommodation package attached. Only the bed daily rate is shown for reference.</>
              )}
            </div>
            <label style={{ display: 'block', marginTop: '0.75rem' }}>
              Discharge notes
              <textarea
                className="form-control"
                rows={3}
                value={dischargeNotes}
                onChange={(event) => setDischargeNotes(event.target.value)}
                placeholder="Discharge summary, follow-up or cleaning notes…"
              />
            </label>
            <div style={{ display: 'flex', justifyContent: 'flex-end', gap: '0.5rem', marginTop: '1rem' }}>
              <button type="button" className="btn btn-secondary" onClick={() => setDischargeFor(null)}>
                Cancel
              </button>
              <button type="submit" className="btn btn-danger-soft" disabled={busy}>
                {busy ? 'Discharging…' : 'Confirm discharge & bill'}
              </button>
            </div>
          </form>
        </Modal>
      )}
    </div>
  );
};
