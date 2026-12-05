import React from 'react';
import { ShieldOff } from 'lucide-react';

const PLANNED = {
  vitals: ['Vitals charting', 'Observation capture', 'Abnormal-flag alerts'],
  records: ['Nursing notes', 'Shift handover', 'Care plan updates'],
  antenatal: ['Antenatal registration', 'Visit tracking (EDD/BP/FHR)', 'Risk flags'],
  deliveries: ['Labour/partograph record', 'Delivery summary', 'Newborn details'],
  postnatal: ['Postnatal visits', 'Mother/baby follow-up', 'Discharge notes'],
  diagnoses: ['Diagnosis capture', 'Problem list', 'Case notes'],
  referrals: ['Referral requests', 'Referral status tracking', 'Handover notes'],
  exams: ['Imaging exam queue', 'Study status tracking', 'Report handoff'],
  inventory: ['Equipment/inventory register', 'Availability tracking', 'Maintenance notes'],
};

export const ModuleNotEnabled = ({ role, tab, label }) => {
  const planned = PLANNED[tab] || ['Workflow design', 'Backend endpoints', 'Browser-verified UI'];
  return (
    <div data-testid="module-not-enabled" data-tab={tab} style={{ maxWidth: 720, margin: '2rem auto', padding: '2rem', background: '#fff', border: '1px solid #e5e7eb', borderRadius: 12 }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 12 }}>
        <ShieldOff size={28} color="#b45309" />
        <div>
          <h1 style={{ margin: 0, fontSize: 22 }}>This module is not yet enabled</h1>
          <p style={{ margin: '4px 0 0', color: '#6b7280' }}>{label || tab} ({role}) is visible in navigation but has no working backend workflow yet.</p>
        </div>
      </div>
      <div style={{ background: '#fffbeb', border: '1px solid #fde68a', borderRadius: 8, padding: '12px 16px' }}>
        <strong style={{ color: '#92400e' }}>Planned</strong>
        <ul style={{ margin: '8px 0 0 18px', color: '#78350f' }}>
          {planned.map((item) => <li key={item}>{item}</li>)}
        </ul>
      </div>
      <p style={{ marginTop: 16, color: '#6b7280', fontSize: 14 }}>No fake data is shown. Actions will be enabled only after backend and browser verification pass.</p>
    </div>
  );
};
