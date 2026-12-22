import { test, expect, type Page } from '@playwright/test';

type Row = Record<string, string | undefined>;

/** A small in-memory backend: linking and unlinking change what is read next. */
async function mockApi(page: Page, contacts: Row[]): Promise<void> {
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
    const guardians = /^\/contacts\/([^/]+)\/guardians(?:\/([^/]+))?$/.exec(path);
    if (guardians) {
      const [, family, id] = guardians;
      const body = (request.postDataJSON() ?? {}) as Row;
      if (request.method() === 'GET') {
        return route.fulfill({ json: contacts.filter((c) => c['family_id'] === family) });
      }
      if (request.method() === 'POST') {
        contacts.push({ ...body, id: 'new', service: 'Tutoring', family_id: family });
        return route.fulfill({ json: { id: 'new' } });
      }
      const row = contacts.find((c) => c['id'] === id)!;
      if (request.method() === 'DELETE') delete row['family_id'];
      else row['relationship'] = body['relationship'];
      return route.fulfill({ json: { id } });
    }
    if (path === '/contacts') {
      const id = url.searchParams.get('id');
      return route.fulfill({ json: id ? contacts.filter((c) => c['id'] === id) : contacts });
    }
    return route.fulfill({ json: [] });
  });
}

test('a second parent is added, opened, and removed from the family', async ({ page }) => {
  await page.setViewportSize({ width: 1400, height: 1000 });
  await mockApi(page, [
    { id: 'c-9', first_name: 'Ada', last_name: 'Admin', service: 'Hiring', status: 'Staff' },
    { id: 'c-1', first_name: 'Casey', last_name: 'Lee', service: 'Tutoring', status: 'Active Client' },
  ]);
  await page.goto('/login');
  await page.getByLabel('Email').fill('admin@example.com');
  await page.getByLabel('Password').fill('Password1!');
  await page.getByRole('button', { name: 'Login' }).click();
  await expect(page).toHaveURL(/\/calendar/);
  await page.getByRole('button', { name: 'Open navigation menu' }).click();
  await page.getByRole('menuitem', { name: 'Contacts' }).click();
  await page.getByRole('cell', { name: 'Casey' }).click();

  // Add a new person.
  await expect(page.getByText('No other parents or guardians.')).toBeVisible();
  await page.getByRole('button', { name: 'Add parent or guardian' }).click();
  const dialog = page.getByRole('dialog');
  await dialog.getByLabel('First Name').fill('Jordan');
  await dialog.getByLabel('Last Name').fill('Reed');
  await dialog.getByLabel('Email Address').fill('jordan@example.com');
  await dialog.getByLabel('Relationship').fill('Father');
  await page.screenshot({ path: test.info().outputPath('dialog.png') });
  await dialog.getByRole('button', { name: 'Add', exact: true }).click();
  await expect(dialog).toBeHidden();
  const row = page.locator('.guardian-row');
  await expect(row).toContainText('Father');
  await page.screenshot({ path: test.info().outputPath('main.png') });

  // Straight to their page: the page must show Jordan, not Casey.
  await row.getByRole('button', { name: 'Jordan Reed', exact: true }).click();
  await expect(page).toHaveURL(/\/contacts\/new$/);
  await expect(page.locator('.family-banner')).toContainText('Father in the family of Casey Lee');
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
