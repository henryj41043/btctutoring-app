import { ComponentFixture, TestBed } from '@angular/core/testing';
import { of, throwError } from 'rxjs';
import { MatDialog } from '@angular/material/dialog';
import { Router } from '@angular/router';
import { ContactGuardians } from './contact-guardians';
import { GuardianDialog } from '../guardian-dialog/guardian-dialog';
import { ContactService } from '../services/contact.service';

const will = {
  id: 'x', first_name: 'Will', last_name: 'King', email: 'will@example.com',
  phone_number: '5550001111', relationship: 'Father',
};

describe('ContactGuardians', () => {
  let closed: unknown;
  const contactService = { getGuardians: jest.fn() };
  const dialog = { open: jest.fn(() => ({ afterClosed: () => of(closed) })) };
  const router = { navigate: jest.fn() };

  const build = (): ComponentFixture<ContactGuardians> => {
    TestBed.configureTestingModule({
      imports: [ContactGuardians],
      providers: [
        { provide: ContactService, useValue: contactService },
        { provide: MatDialog, useValue: dialog },
        { provide: Router, useValue: router },
      ],
    });
    const fixture = TestBed.createComponent(ContactGuardians);
    fixture.componentRef.setInput('contactId', 'm');
    fixture.detectChanges();
    return fixture;
  };
  const host = (f: ComponentFixture<ContactGuardians>) => f.nativeElement as HTMLElement;
  const click = (f: ComponentFixture<ContactGuardians>, label: string) =>
    host(f).querySelector<HTMLButtonElement>(`[aria-label="${label}"]`)!.click();

  beforeEach(() => {
    jest.clearAllMocks();
    closed = undefined;
    contactService.getGuardians.mockReturnValue(of([will]));
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
  });

  it('lists each extra parent with their relationship and details', () => {
    const text = host(build()).textContent!;
    expect(contactService.getGuardians).toHaveBeenCalledWith('m');
    for (const part of ['Will King', 'Father', 'will@example.com', '(555) 000 - 1111']) {
      expect(text).toContain(part);
    }
  });

  it('says what each one pays of the bill, now and as planned', () => {
    contactService.getGuardians.mockReturnValue(of([
      { ...will, billing_shares: [
        { from_month: '2020-01', kind: 'percent', value: 50 }, { from_month: '2099-01', kind: 'fixed', value: 80 }] },
      { ...will, id: 'y', first_name: 'Bea' },
    ]));
    const rows = [...host(build()).querySelectorAll('.guardian-row')].map(row => row.textContent!);
    expect(rows[0]).toContain('Pays 50% of the bill');
    expect(rows[0]).toContain('From January 2099: $80.00 a month');
    expect(rows[1]).toContain('Pays no part of the bill');
    expect(rows[1]).not.toContain('From');
  });

  it('says who also gets the session notes', () => {
    contactService.getGuardians.mockReturnValue(of([
      { ...will, family_emails: true },
      { ...will, id: 'y', email: '', family_emails: true },
      { ...will, id: 'z' },
    ]));
    const rows = [...host(build()).querySelectorAll('.guardian-row')].map(row => row.textContent!);
    expect(rows[0]).toContain('Gets the session notes');
    expect(rows[1]).toContain('Session notes: no email address yet');
    expect(rows[2]).not.toContain('ession notes');
  });

  it('says so when there is nobody else, or when the list cannot be loaded', () => {
    contactService.getGuardians.mockReturnValue(of([]));
    expect(host(build()).textContent).toContain('No other parents or guardians.');
    TestBed.resetTestingModule();
    contactService.getGuardians.mockReturnValue(throwError(() => new Error('boom')));
    expect(host(build()).textContent).toContain('could not be loaded');
  });

  it('opens their own contact page', () => {
    const f = build();
    host(f).querySelector<HTMLButtonElement>('.guardian-name')!.click();
    expect(router.navigate).toHaveBeenCalledWith(['/contacts', 'x']);
  });

  it.each([
    ['Add parent or guardian', { mode: 'add', familyId: 'm' }],
    ['Edit Will King', { mode: 'edit', familyId: 'm', guardian: will }],
    ["Set Will King's share of the bill", { mode: 'share', familyId: 'm', guardian: will }],
    ['Remove Will King from the family', { mode: 'remove', familyId: 'm', guardian: will }],
  ])('%s opens the dialog, and reloads only after a change', (label, data) => {
    const f = build();
    click(f, label);
    expect(dialog.open).toHaveBeenCalledWith(GuardianDialog, expect.objectContaining({ data }));
    expect(contactService.getGuardians).toHaveBeenCalledTimes(1);
    closed = true;
    click(f, label);
    expect(contactService.getGuardians).toHaveBeenCalledTimes(2);
  });
});
