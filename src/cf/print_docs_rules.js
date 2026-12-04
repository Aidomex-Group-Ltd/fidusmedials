export function esc(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
export function money(amount, currency = 'UGX') {
  const n = Number(amount || 0);
  return `${currency} ${n.toLocaleString('en-US')}`;
}
export function verificationCode(prefix, id) {
  const raw = `${prefix}|${id}`;
  let h = 2166136261;
  for (let i = 0; i < raw.length; i++) { h ^= raw.charCodeAt(i); h = Math.imul(h, 16777619); }
  return `${prefix}-${(h >>> 0).toString(36).toUpperCase()}-${String(id).slice(-6).toUpperCase()}`;
}
export function docShell({ title, subtitle, docNumber, verification, bodyHtml }) {
  const v = esc(verification || '');
  return `<!doctype html><html><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1">
<title>${esc(title)} ${esc(docNumber || '')}</title>
<style>
  body{font-family:Arial,Helvetica,sans-serif;color:#111;margin:0;padding:24px;font-size:12px;line-height:1.45}
  .header{display:flex;justify-content:space-between;gap:16px;border-bottom:2px solid #0b5; padding-bottom:10px;margin-bottom:14px}
  .brand h1{margin:0;font-size:20px;color:#0a5a3a}.brand p{margin:2px 0;color:#444}
  .meta{text-align:right}.meta .doc{font-size:14px;font-weight:700}
  .badge{display:inline-block;padding:2px 8px;border:1px solid #999;border-radius:10px;font-size:11px}
  table{width:100%;border-collapse:collapse;margin:10px 0}th,td{border:1px solid #ddd;padding:6px;vertical-align:top}th{background:#f5f7f6;text-align:left}
  .grid{display:grid;grid-template-columns:1fr 1fr;gap:10px;margin:10px 0}.box{border:1px solid #ddd;padding:8px}
  .muted{color:#555}.total{font-size:14px;font-weight:700}
  .footer{margin-top:18px;border-top:1px solid #ddd;padding-top:8px;display:flex;justify-content:space-between;gap:12px}
  .qr{border:1px dashed #666;padding:8px;font-family:monospace;font-size:10px;max-width:320px;word-break:break-all}
  .no-print{margin-bottom:12px}
  @media print{.no-print{display:none}body{padding:8mm}}
</style></head><body>
<div class="no-print"><button onclick="window.print()">Print / Save as PDF</button></div>
<div class="header">
  <div class="brand"><h1>FIDUS MEDICAL CENTER</h1><p>Quality care you can trust</p><p class="muted">${esc(subtitle || '')}</p></div>
  <div class="meta"><div class="doc">${esc(title)}</div><div>Document No: <b>${esc(docNumber || '-')}</b></div><div class="muted">Generated: ${esc(new Date().toISOString())}</div><div class="badge">Verification: ${v}</div></div>
</div>
${bodyHtml}
<div class="footer"><div class="muted">This is a system-generated document from Fidus HMS. Verify using the code/QR payload below.</div><div class="qr">QR/VERIFY:${v}<br>DOC:${esc(docNumber||'-')}</div></div>
</body></html>`;
}

export function toCsv(rows, columns) {
  const cols = columns && columns.length ? columns : Object.keys(rows[0] || {});
  const line = (vals) => vals.map((v) => `"${String(v ?? '').replace(/"/g, '""')}"`).join(',');
  return [line(cols), ...(rows || []).map((r) => line(cols.map((c) => r[c])))].join('\n');
}
