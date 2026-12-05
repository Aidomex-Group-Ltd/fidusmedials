import { test, expect } from '@playwright/test';
import fs from 'node:fs';

function loadEnvFile(file) {
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^([A-Z0-9_]+)=(.*)$/);
    if (m && !process.env[m[1]]) process.env[m[1]] = m[2];
  }
}
loadEnvFile('.env.e2e');

const BASE = process.env.E2E_BASE_URL || 'https://fidus-staging-e2e.aidomexgroupltd.workers.dev';
const PASSWORD = process.env.E2E_PASSWORD;
const DOMAIN = process.env.E2E_EMAIL_DOMAIN || 'e2e.fidus.local';

const ROLE_CASES = [
  { role: 'Receptionist', tabs: ['dashboard','appointments','patients','doctors','wards','prescriptions','billing','vault'] },
  { role: 'Doctor', tabs: ['overview','prescriptions','patients','scans'] },
  { role: 'Nurse', tabs: ['overview','patients','vitals','records'] },
  { role: 'Midwife', tabs: ['overview','antenatal','deliveries','postnatal'] },
  { role: 'Laboratory Staff', tabs: ['overview','samples','results','reports'] },
  { role: 'Pharmacist', tabs: ['overview','inventory','prescriptions','favorites'] },
  { role: 'Radiology Staff', tabs: ['overview','exams','reports','inventory'] },
  { role: 'Billing / Finance Staff', tabs: ['dashboard','invoices','payments','reports'] },
  { role: 'Admin & Finance', tabs: ['dashboard','invoices','payments','reports'] },
  { role: 'System Administrator', tabs: ['dashboard','admin-staff','admin-invitations','admin-accommodation','admin-pricing','admin-audit','appointments','patients','doctors','wards','prescriptions','billing','vault'] },
  { role: 'Patient', tabs: ['overview','appointments','prescriptions','reports','billing','profile'] },
];

const emailFor = (role) => `e2e_${role.toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '')}@${DOMAIN}`;

async function loginUI(page, role) {
  const email = emailFor(role);
  const loginPath = role === 'Patient' ? '/login' : '/staff/login';
  await page.goto(`${BASE}${loginPath}`);
  await page.getByLabel(/email/i).fill(email);
  await page.getByLabel(/password/i).fill(PASSWORD);
  await page.getByRole('button', { name: /sign in|login/i }).click();
  await page.waitForURL(/\/app\//, { timeout: 15000 });
}

for (const vp of [{ name: 'mobile', width: 375, height: 812 }, { name: 'desktop', width: 1280, height: 800 }]) {
  test.describe(`nav ${vp.name}`, () => {
    test.use({ viewport: { width: vp.width, height: vp.height } });

    for (const c of ROLE_CASES) {
      test(`${c.role} sidebar + tabs + forbidden`, async ({ page }) => {
        test.skip(!PASSWORD, 'E2E_PASSWORD required');
        const errors = [];
        const bad = [];
        page.on('pageerror', (e) => errors.push(String(e)));
        page.on('console', (msg) => { if (msg.type() === 'error') errors.push(msg.text()); });
        page.on('response', (res) => { if (res.status() >= 400 && res.url().includes('/api/')) bad.push({ url: res.url(), status: res.status() }); });

        await loginUI(page, c.role);

        const navIds = await page.locator('[data-testid^="nav-"]').evaluateAll((els) => els.map((e) => e.getAttribute('data-tab')));
        expect(navIds).toEqual(c.tabs);
        const navLabels = await page.locator('[data-testid^="nav-"] span').evaluateAll((els) => els.map((e) => e.textContent.trim()));
        expect(navLabels.length).toEqual(c.tabs.length);

        for (const tab of c.tabs) {
          await page.locator(`[data-testid="nav-${tab}"]`).click();
          await expect(page).toHaveURL(new RegExp(`/app/${tab}$`));
          const notEnabled = page.locator('[data-testid="module-not-enabled"]');
          const forbidden = page.locator('[data-testid="forbidden-tab"]');
          await expect(forbidden).toHaveCount(0);
          const hasNotEnabled = await notEnabled.count();
          if (hasNotEnabled) await expect(notEnabled).toHaveAttribute('data-tab', tab);
          await page.screenshot({ path: `test-results/ui-audit/${c.role.replace(/[^a-z0-9]+/gi,'_')}/${vp.name}-${tab}.png`, fullPage: true });
        }

        const foreign = ['/app/admin-staff', '/app/vault', '/app/__nope__'].filter((p) => !c.tabs.includes(p.split('/').pop()));
        for (const path of foreign.slice(0, 3)) {
          await page.goto(`${BASE}${path}`);
          await expect(page.locator('[data-testid="forbidden-tab"]')).toBeVisible();
          await page.screenshot({ path: `test-results/ui-audit/${c.role.replace(/[^a-z0-9]+/gi,'_')}/${vp.name}-forbidden-${path.split('/').pop()}.png`, fullPage: true });
        }

        const severe = errors.filter((e) => !/favicon|ResizeObserver|chrome-extension/i.test(e));
        expect(severe, `console/page errors: ${severe.join('\n')}`).toEqual([]);
        const severeBad = bad.filter((b) => b.status >= 500);
        expect(severeBad, `5xx: ${JSON.stringify(severeBad)}`).toEqual([]);
      });
    }
  });
}
