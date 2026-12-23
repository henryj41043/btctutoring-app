import { test, expect, type Page } from '@playwright/test';

const adminUser = {
  username: 'admin@example.com',
  email: 'admin@example.com',
  groups: ['Admins'],
  contact: 'c-9',
};

// Two tutors share a first name, and a student has a tutor's last name:
// typing a name in the search box cannot separate them.
const contacts = [
  { id: 'c-9', first_name: 'Ada', last_name: 'Admin', user_group: 'Admins' },
  { id: 't-lee', first_name: 'Casey', last_name: 'Lee', service: 'Hiring', status: 'Staff' },
  { id: 't-reed', first_name: 'Casey', last_name: 'Reed', service: 'Hiring', status: 'Staff' },
  { id: 't-king', first_name: 'Will', last_name: 'King', service: 'Hiring', status: 'Staff' },
];

/** Today at the given hour, as the API sends it. */
const today = (hour: number): string => {
  const d = new Date();
  d.setHours(hour, 0, 0, 0);
  return d.toISOString();
};

const session = (id: string, tutorId: string, tutorName: string, student: string, hour: number) => ({
  id,
  type: 'TUTORING',
  status: 'Pending',
  tutor_id: tutorId,
  tutor_name: tutorName,
  student_id: `st-${id}`,
  student_name: student,
  start_datetime: today(hour),
  end_datetime: today(hour + 1),
  notes: '',
});

const sessions = [
  session('s-1', 't-lee', 'Casey L.', 'Pat Young', 9),
  session('s-2', 't-reed', 'Casey R.', 'Jordan Lee', 11),
  session('s-3', 't-king', 'Will', 'Kai Stone', 13),
];

async function mockApi(page: Page): Promise<void> {
  await page.route('http://localhost:3000/**', (route) => {
    const url = route.request().url();
    if (url.includes('/auth/login')) {
      return route.fulfill({ json: { AccessToken: 'access', IdToken: 'id' } });
    }
    if (/\/auth(\?|$)/.test(url)) {
      return route.fulfill({ json: adminUser });
    }
    if (url.includes('/contacts')) {
      return route.fulfill({ json: contacts });
    }
    if (url.includes('/sessions')) {
      return route.fulfill({ json: sessions });
    }
    return route.fulfill({ json: [] });
  });
}

const titles = (page: Page) => page.locator('.cal-event-title');

test.describe('Calendar tutor picker', () => {
  test('shows exactly the picked tutor when names overlap, and everyone again on "All tutors"', async ({ page }) => {
    await mockApi(page);
    await page.goto('/login');
    await page.getByLabel('Email').fill('admin@example.com');
    await page.getByLabel('Password').fill('Password1!');
    await page.getByRole('button', { name: 'Login' }).click();
    await expect(page).toHaveURL(/\/calendar/);
    await page.getByRole('button', { name: 'Day', exact: true }).click();
    await expect(titles(page)).toHaveCount(3);

    // The search box mixes the two Caseys, and "Lee" also finds a student.
    const search = page.getByPlaceholder('Tutor or student');
    await search.fill('casey');
    await expect(titles(page)).toHaveCount(2);
    await search.fill('lee');
    await expect(titles(page)).toHaveCount(1);
    await expect(titles(page)).toContainText(['Casey R. with Jordan Lee']);
    await search.fill('');
    await expect(titles(page)).toHaveCount(3);

    // The picker lists tutors by full name and filters by the tutor.
    const picker = page.getByRole('combobox', { name: 'Tutor' });
    await picker.click();
    await expect(page.getByRole('option')).toHaveText([
      'All tutors', 'Casey Lee', 'Casey Reed', 'Will King',
    ]);
    await page.getByRole('option', { name: 'Casey Lee' }).click();
    await expect(titles(page)).toHaveCount(1);
    await expect(titles(page)).toContainText(['Casey L. with Pat Young']);
    await expect(picker).toContainText('Casey Lee');

    // The choice holds while changing the view.
    await page.getByRole('button', { name: 'Week', exact: true }).click();
    await expect(titles(page)).toHaveCount(1);

    await picker.click();
    await page.getByRole('option', { name: 'All tutors' }).click();
    await expect(titles(page)).toHaveCount(3);
  });
});
