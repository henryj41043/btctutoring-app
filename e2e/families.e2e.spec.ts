import { test, expect, type Page } from '@playwright/test';

type Share = { from_month: string; kind: 'percent' | 'fixed'; value: number };
type Row = Record<string, string | undefined> & { billing_shares?: Share[]; family_emails?: boolean };

/** What the mock recorded of the calls that change something. */
interface Seen {
  payments: Record<string, unknown>[];
}

/** One family's $362 month as the service would send it, divided by the shares on its extra parents. */
function statementFor(main: Row, contacts: Row[], month: string, paid: Set<string>): unknown {
  const name = (c: Row): string => `${c['first_name']} ${c['last_name']}`;
  const payers = contacts
    .filter((c) => c['family_id'] === main['id'] && (c.billing_shares?.at(-1)?.value ?? 0) > 0)
    .map((c) => ({ contact_id: c['id']!, name: name(c), kind: 'percent', value: c.billing_shares!.at(-1)!.value }));
  const others = payers.map((p) => ({
    contact_id: p.contact_id, name: p.name, primary: false, amount: Math.floor(362 * p.value) / 100, paid: paid.has(p.contact_id),
  }));
  const rest = Math.round((362 - others.reduce((sum, part) => sum + part.amount, 0)) * 100) / 100;
  const parts = [{ contact_id: main['id']!, name: name(main), primary: true, amount: rest, paid: paid.has('main') }, ...others];
  return {
    contact_id: main['id'], contact_name: name(main), month, cycle: 'monthly',
    lines: [{
      student_id: 's-1', student_name: 'Pat', kind: 'package', package: 'Succeed', from: `${month}-01`, to: `${month}-28`,
      sessions_billed: 4, sessions_in_month: 4, rate: 90.5, monthly_price: 362, amount: 362,
      discount_percent: 0, discount_amount: 0, net: 362, flags: [],
    }],
    package_gross: 362, package_subtotal: 362, sibling_discount_percent: 0, sibling_discount_amount: 0,
    group_fee: 0, group_students: [], total: 362, total_due: 362, flags: [], needs_attention: false,
    dues: [{
      day: 1, period_start: `${month}-01`, derived: 362, override: null, amount: 362,
      paid: parts.every((part) => part.paid), ...(payers.length > 0 ? { parts } : {}),
    }],
    ...(payers.length > 0 ? { payers } : {}),
  };
}

/** A small in-memory backend: linking and unlinking change what is read next. */
async function mockApi(page: Page, contacts: Row[]): Promise<Seen> {
  const seen: Seen = { payments: [] };
  const paid = new Set<string>();
  await page.route('http://localhost:3000/**', (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const path = url.pathname;
    if (path === '/auth/login') return route.fulfill({ json: { AccessToken: 'access', IdToken: 'id' } });
    if (path === '/auth') {
      return route.fulfill({
        json: { username: 'a', email: 'admin@example.com', groups: ['Admins'], contact: 'c-9' },
      });
    }
    if (path === '/billing/statements') {
      const month = url.searchParams.get('month')!;
      const main = contacts.find((c) => c['id'] === 'c-1')!;
      return route.fulfill({ json: [statementFor(main, contacts, month, paid)] });
    }
    if (path === '/billing' && request.method() === 'POST') {
      const record = request.postDataJSON() as Record<string, unknown>;
      seen.payments.push(record);
      const who = (record['payer_id'] as string | undefined) ?? 'main';
      if (record['paid']) paid.add(who);
      else paid.delete(who);
      return route.fulfill({ json: { id: 'r' } });
    }
    const guardians = /^\/contacts\/([^/]+)\/guardians(?:\/([^/]+))?(\/share)?$/.exec(path);
    if (guardians) {
      const [, family, id, share] = guardians;
      const body = (request.postDataJSON() ?? {}) as Row;
      if (share) {
        const row = contacts.find((c) => c['id'] === id)!;
        row.billing_shares = [...(row.billing_shares ?? []), body as unknown as Share];
        return route.fulfill({ json: { id, billing_shares: row.billing_shares } });
      }
      if (request.method() === 'GET') {
        return route.fulfill({ json: contacts.filter((c) => c['family_id'] === family) });
      }
      if (request.method() === 'POST') {
        contacts.push({ ...body, id: 'new', service: 'Tutoring', family_id: family });
        return route.fulfill({ json: { id: 'new' } });
      }
      const row = contacts.find((c) => c['id'] === id)!;
      if (request.method() === 'DELETE') delete row['family_id'];
      else Object.assign(row, { relationship: body['relationship'], family_emails: body.family_emails });
      return route.fulfill({ json: { id } });
    }
    if (path === '/contacts') {
      const id = url.searchParams.get('id');
      return route.fulfill({ json: id ? contacts.filter((c) => c['id'] === id) : contacts });
    }
    return route.fulfill({ json: [] });
  });
  return seen;
}

async function signIn(page: Page): Promise<void> {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@example.com');
  await page.getByLabel('Password').fill('Password1!');
  await page.getByRole('button', { name: 'Login' }).click();
  await expect(page).toHaveURL(/\/calendar/);
}

async function openFromMenu(page: Page, item: string): Promise<void> {
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.getByRole('menuitem', { name: item }).click();
}

test('a second parent is added, opened, and removed from the family', async ({ page }) => {
  await mockApi(page, [
    { id: 'c-9', first_name: 'Ada', last_name: 'Admin', service: 'Hiring', status: 'Staff' },
    { id: 'c-1', first_name: 'Casey', last_name: 'Lee', service: 'Tutoring', status: 'Active Client' },
  ]);
  await signIn(page);
  await openFromMenu(page, 'Contacts');
  await page.getByRole('cell', { name: 'Casey' }).click();

  // Add a new person.
  await expect(page.getByText('No other parents or guardians.')).toBeVisible();
  await page.getByRole('button', { name: 'Add parent or guardian' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First Name').fill('Jordan');
  await dialog.getByLabel('Last Name').fill('Reed');
  await dialog.getByLabel('Email Address').fill('jordan@example.com');
  await dialog.getByLabel('Relationship').fill('Father');
  await dialog.getByRole('checkbox', { name: "Also email them the family's session notes" }).check();
  await page.screenshot({ path: test.info().outputPath('dialog.png') });
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  const row = page.locator('.guardian-row');
  await expect(row).toContainText('Father');
  await expect(row).toContainText('Gets the session notes');
  await page.screenshot({ path: test.info().outputPath('main.png') });

  // The session notes can be turned off again from Edit.
  await row.getByRole('button', { name: 'Edit Jordan Reed' }).click();
  const notes = dialog.getByRole('checkbox', { name: "Also email them the family's session notes" });
  await expect(notes).toBeChecked();
  await notes.uncheck();
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).not.toContainText('session notes');

  // Straight to their page: the page must show Jordan, not Casey.
  await row.getByRole('button', { name: 'Jordan Reed', exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\/new$/);
  await expect(page.locator('.family-banner')).toContainText('Father in the family of Casey Lee');
  await expect(page.locator('.family-banner')).toContainText('new emails are on that page');
  await expect(page.getByLabel('First Name')).toHaveValue('Jordan');
  await expect(page.getByRole('heading', { name: 'Students' })).toBeHidden();
  await page.screenshot({ path: test.info().outputPath('extra.png') });

  // Back shows the main parent again.
  await page.goBack();
  await expect(page.getByLabel('First Name')).toHaveValue('Casey');

  // The contacts table names the family and shows the family's status.
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.getByRole('menuitem', { name: 'Contacts' }).click();
  const listed = page.getByRole('row', { name: /Jordan/ });
  await expect(listed).toContainText('Family of Casey Lee');
  await expect(listed).toContainText('Active Client');
  await page.screenshot({ path: test.info().outputPath('table.png') });

  // Remove the link again.
  await page.getByRole('cell', { name: 'Casey', exact: true }).click();
  await page.getByRole('button', { name: 'Remove Jordan Reed from the family' }).click();
  await dialog.getByRole('button', { name: 'Remove' }).click();
  await expect(page.getByText('No other parents or guardians.')).toBeVisible();
});

test("a second parent's share is set, shown on Billing, and paid on its own", async ({ page }) => {
  const seen = await mockApi(page, [
    { id: 'c-9', first_name: 'Ada', last_name: 'Admin', service: 'Hiring', status: 'Staff' },
    { id: 'c-1', first_name: 'Casey', last_name: 'Lee', service: 'Tutoring', status: 'Active Client' },
    { id: 'c-2', first_name: 'Jordan', last_name: 'Reed', service: 'Tutoring', family_id: 'c-1', relationship: 'Father' },
  ]);
  await signIn(page);
  await openFromMenu(page, 'Contacts');
  await page.getByRole('cell', { name: 'Casey', exact: true }).click();

  // On the family's page: Jordan pays nothing yet; give him a quarter of the bill.
  const row = page.locator('.guardian-row');
  await expect(row).toContainText('Pays no part of the bill');
  await row.getByRole('button', { name: "Set Jordan Reed's share of the bill" }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText("Jordan Reed's share of the bill");
  await dialog.getByLabel('Percent of the bill').fill('25');
  await page.screenshot({ path: test.info().outputPath('share-dialog.png') });
  await dialog.getByRole('button', { name: 'Save' }).click();
  await expect(dialog).toBeHidden();
  await expect(row).toContainText('Pays 25% of the bill');
  await page.screenshot({ path: test.info().outputPath('share-set.png') });

  // Billing: still one row for the family, with each parent's part and paid box.
  await openFromMenu(page, 'Billing');
  const family = page.locator('tr.billing-row-link');
  await expect(family).toHaveCount(1);
  await expect(family.locator('.due-part')).toHaveText(['Casey Lee$271.50', 'Jordan Reed$90.50']);
  await expect(family.locator('td.mat-column-total')).toHaveText('$362.00');
  const jordan = family.getByRole('checkbox', { name: 'Jordan Reed' });
  const casey = family.getByRole('checkbox', { name: 'Casey Lee' });
  await jordan.check();
  await expect(jordan).toBeChecked();
  await expect(casey).not.toBeChecked();
  expect(seen.payments).toHaveLength(1);
  expect(seen.payments[0]).toMatchObject({ contact_id: 'c-1', payer_id: 'c-2', amount: 90.5, paid: true });
  expect('amount_override' in seen.payments[0]).toBe(false);

  await casey.check();
  await expect(casey).toBeChecked();
  expect(seen.payments[1]).toMatchObject({ contact_id: 'c-1', amount: 271.5, paid: true });
  expect('payer_id' in seen.payments[1]).toBe(false);

  await family.getByRole('button', { name: 'Show breakdown' }).click();
  await expect(page.locator('.detail-split')).toHaveText('Bill divided: Jordan Reed pays 25% of the bill; Casey Lee pays the rest');
  await page.screenshot({ path: test.info().outputPath('billing.png') });
  await expect(family).toHaveCount(1);
});
