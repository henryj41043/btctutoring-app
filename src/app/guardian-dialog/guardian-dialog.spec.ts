import { ComponentFixture, TestBed } from '@angular/core/testing';
import { MAT_DIALOG_DATA, MatDialogRef } from '@angular/material/dialog';
import { FormGroup } from '@angular/forms';
import { NoopAnimationsModule } from '@angular/platform-browser/animations';
import { of, throwError } from 'rxjs';
import { GuardianDialog, GuardianDialogData } from './guardian-dialog';
import { ContactService } from '../services/contact.service';
import { FilterSelectOption } from '../filter-select/filter-select';

const will = {
  id: 'x', first_name: 'Will', last_name: 'King', email: '', phone_number: '', relationship: 'Father',
};

interface Internals {
  form: FormGroup;
  shareForm: FormGroup;
  monthOptions: { value: string; label: string }[];
  source: 'new' | 'existing';
  existingOptions: FilterSelectOption[];
  error: string;
  working: boolean;
  confirm(): void;
  cancel(): void;
}

describe('GuardianDialog', () => {
  const contactService = {
    getContactsSummary: jest.fn(), addGuardian: jest.fn(), updateGuardian: jest.fn(), removeGuardian: jest.fn(),
    setShare: jest.fn(),
  };
  const dialogRef = { close: jest.fn() };
  let fixture: ComponentFixture<GuardianDialog>;

  const build = (data: GuardianDialogData): Internals => {
    TestBed.configureTestingModule({
      imports: [GuardianDialog, NoopAnimationsModule],
      providers: [
        { provide: MAT_DIALOG_DATA, useValue: data },
        { provide: MatDialogRef, useValue: dialogRef },
        { provide: ContactService, useValue: contactService },
      ],
    });
    fixture = TestBed.createComponent(GuardianDialog);
    fixture.detectChanges();
    return fixture.componentInstance as unknown as Internals;
  };
  const text = () => (fixture.nativeElement as HTMLElement).textContent!;

  beforeEach(() => {
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    contactService.getContactsSummary.mockReturnValue(of([]));
    contactService.addGuardian.mockReturnValue(of({ id: 'n' }));
    contactService.updateGuardian.mockReturnValue(of({ id: 'x' }));
    contactService.removeGuardian.mockReturnValue(of({ id: 'x' }));
    contactService.setShare.mockReturnValue(of({ id: 'x', billing_shares: [] }));
  });

  describe('add', () => {
    const data: GuardianDialogData = { mode: 'add', familyId: 'm' };

    it('adds a new person', () => {
      const c = build(data);
      c.form.patchValue({ first_name: 'Will', email: 'w@example.com', relationship: 'Father' });
      c.confirm();
      expect(contactService.addGuardian).toHaveBeenCalledWith('m', {
        first_name: 'Will', last_name: '', email: 'w@example.com', phone_number: '', relationship: 'Father',
        family_emails: false,
      });
      expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('can have the new person also get the session notes', () => {
      const c = build(data);
      expect(text()).toContain("Also email them the family's session notes");
      c.form.patchValue({ first_name: 'Will', family_emails: true });
      c.confirm();
      expect(contactService.addGuardian.mock.calls[0][1].family_emails).toBe(true);
    });

    it('needs a name and a valid email first', () => {
      const c = build(data);
      c.confirm();
      expect(c.error).toBe('Enter a name.');
      c.form.patchValue({ last_name: 'King', email: 'nope' });
      c.confirm();
      expect(contactService.addGuardian).not.toHaveBeenCalled();
      c.form.patchValue({ email: '' });
      c.confirm();
      expect(contactService.addGuardian).toHaveBeenCalledTimes(1);
    });

    it('links an existing contact', () => {
      const c = build(data);
      c.source = 'existing';
      c.confirm();
      expect(c.error).toBe('Pick a contact.');
      c.form.patchValue({ contact_id: 'o', email: 'left-over', relationship: 'Aunt' });
      c.confirm();
      expect(contactService.addGuardian).toHaveBeenCalledWith(
        'm', { contact_id: 'o', relationship: 'Aunt', family_emails: false });
    });

    it('offers only people who could join: no staff, no applicants, nobody already in a family', () => {
      contactService.getContactsSummary.mockReturnValue(of([
        { id: 'm', first_name: 'Main', service: 'Tutoring' },
        { id: 'z', first_name: 'Zoe', service: 'Tutoring', email: 'z@example.com' },
        { id: 'b', first_name: 'Bea', service: 'Newsletter' },
        { id: 's', first_name: 'Staff', service: 'Hiring' },
        { id: 'a', first_name: 'App', service: 'Employment Inquiry' },
        { id: 'l', first_name: 'Linked', service: 'Tutoring', family_id: 'q' },
        { id: 'h', first_name: 'Head', service: 'Tutoring' },
        { id: 'k', first_name: 'Kid', service: 'Tutoring', family_id: 'h' },
      ]));
      expect(build(data).existingOptions).toEqual([
        { value: 'b', label: 'Bea' },
        { value: 'z', label: 'Zoe (z@example.com)' },
      ]);
    });

    it('still works for a new person when the contact list fails to load', () => {
      contactService.getContactsSummary.mockReturnValue(throwError(() => new Error('boom')));
      expect(build(data).existingOptions).toEqual([]);
    });

    it('shows why the service refused, and can be tried again', () => {
      contactService.addGuardian.mockReturnValue(
        throwError(() => ({ status: 409, error: { message: 'A contact with this email already exists.' } })));
      const c = build(data);
      c.form.patchValue({ first_name: 'Will' });
      c.confirm();
      expect(c.error).toBe(
        'A contact with this email already exists. Choose "Existing contact" to link them instead.');
      expect(c.working).toBe(false);
      c.source = 'existing';
      c.form.patchValue({ contact_id: 'o' });
      contactService.addGuardian.mockReturnValue(
        throwError(() => ({ status: 409, error: { message: 'This person already belongs to another family.' } })));
      c.confirm();
      expect(c.error).toBe('This person already belongs to another family.');
      contactService.addGuardian.mockReturnValue(throwError(() => new Error('offline')));
      c.confirm();
      expect(c.error).toBe('Something went wrong. Please try again.');
      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  });

  it('tells whoever adds a parent how the bill gets divided', () => {
    build({ mode: 'add', familyId: 'm' });
    expect(text()).toContain('The main parent still gets the whole bill.');
    expect(text()).not.toContain('family emails');
    expect(text()).toContain("set this person's share after adding them");
  });

  describe('share of the bill', () => {
    const half = { from_month: '2026-10', kind: 'percent' as const, value: 50 };
    const paying = { ...will, billing_shares: [half] };
    const data = (guardian: typeof will = paying): GuardianDialogData => ({ mode: 'share', familyId: 'm', guardian });

    beforeEach(() => jest.useFakeTimers({
      now: new Date(2026, 11, 22, 12, 0),
      doNotFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'setImmediate', 'clearImmediate',
        'queueMicrotask', 'nextTick', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance'],
    }));
    afterEach(() => jest.useRealTimers());

    it('starts from what they pay now, from this month', () => {
      const c = build(data());
      expect(c.shareForm.value).toEqual({ share_kind: 'percent', share_value: 50, share_from: '2026-12' });
      expect(text()).toContain("Will King's share of the bill");
      expect(text()).toContain('Pays 50% of the bill');
      expect(text()).toContain('The main parent pays the rest.');
      expect(text()).not.toContain('Relationship');
      expect(contactService.getContactsSummary).not.toHaveBeenCalled();
    });

    it('starts blank for someone who pays nothing, and lists what is planned', () => {
      const c = build(data({ ...will, billing_shares: [{ from_month: '2027-03', kind: 'fixed', value: 100 }] }));
      expect(c.shareForm.value).toEqual({ share_kind: 'percent', share_value: null, share_from: '2026-12' });
      expect(text()).toContain('Pays no part of the bill. From March 2027: $100.00 a month');
      TestBed.resetTestingModule();
      expect(build(data(will)).shareForm.value.share_value).toBeNull();
    });

    it('offers this month and the eleven after it', () => {
      const months = build(data()).monthOptions;
      expect(months).toHaveLength(12);
      expect(months[0]).toEqual({ value: '2026-12', label: 'December 2026' });
      expect(months[1]).toEqual({ value: '2027-01', label: 'January 2027' });
      expect(months[11]).toEqual({ value: '2027-11', label: 'November 2027' });
    });

    it('saves a percentage from the chosen month', () => {
      const c = build(data());
      c.shareForm.patchValue({ share_value: 33.33, share_from: '2027-02' });
      c.confirm();
      expect(contactService.setShare).toHaveBeenCalledWith('m', 'x', { from_month: '2027-02', kind: 'percent', value: 33.33 });
      expect(dialogRef.close).toHaveBeenCalledWith(true);
    });

    it('saves a dollar amount a month', () => {
      const c = build(data());
      c.shareForm.patchValue({ share_kind: 'fixed', share_value: 125.5 });
      c.confirm();
      expect(contactService.setShare).toHaveBeenCalledWith('m', 'x', { from_month: '2026-12', kind: 'fixed', value: 125.5 });
    });

    it('"No share" ends it from the chosen month and hides the amount', () => {
      const c = build(data());
      c.shareForm.patchValue({ share_kind: 'none', share_from: '2027-01' });
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('input[formControlName="share_value"]')).toBeNull();
      c.confirm();
      expect(contactService.setShare).toHaveBeenCalledWith('m', 'x', { from_month: '2027-01', kind: 'percent', value: 0 });
      expect(c.error).toBe('');
    });

    it('labels the amount by its kind', () => {
      const c = build(data());
      expect(text()).toContain('Percent of the bill');
      c.shareForm.patchValue({ share_kind: 'fixed' });
      fixture.detectChanges();
      expect(text()).toContain('Dollars a month');
    });

    it.each([
      ['percent', null, 'Enter a percentage above 0, up to 100.'],
      ['percent', 0, 'Enter a percentage above 0, up to 100.'],
      ['percent', 100.01, 'Enter a percentage above 0, up to 100.'],
      ['percent', 33.333, 'Use at most two decimal places.'],
      ['fixed', null, 'Enter a dollar amount above 0.'],
      ['fixed', -5, 'Enter a dollar amount above 0.'],
      ['fixed', 10.005, 'Use at most two decimal places.'],
    ])('refuses %s %s before anything is sent', (share_kind, share_value, message) => {
      const c = build(data());
      c.shareForm.patchValue({ share_kind, share_value });
      c.confirm();
      expect(c.error).toBe(message);
      expect(contactService.setShare).not.toHaveBeenCalled();
      expect(c.working).toBe(false);
    });

    it.each([['percent', 100], ['fixed', 1250]])('accepts %s %s', (share_kind, share_value) => {
      const c = build(data());
      c.shareForm.patchValue({ share_kind, share_value });
      c.confirm();
      expect(contactService.setShare).toHaveBeenCalledWith('m', 'x', { from_month: '2026-12', kind: share_kind, value: share_value });
    });

    it("shows the service's own reason when it refuses", () => {
      const message = 'A payment is already recorded for December 2026. Start the change in a later month.';
      contactService.setShare.mockReturnValue(throwError(() => ({ status: 409, error: { message } })));
      const c = build(data());
      c.confirm();
      expect(c.error).toBe(message);
      expect(c.working).toBe(false);
      expect(dialogRef.close).not.toHaveBeenCalled();
    });
  });

  it('edit changes the relationship', () => {
    const c = build({ mode: 'edit', familyId: 'm', guardian: will });
    expect(text()).toContain('Will King');
    expect(contactService.getContactsSummary).not.toHaveBeenCalled();
    c.form.patchValue({ relationship: 'Stepfather' });
    c.confirm();
    expect(contactService.updateGuardian).toHaveBeenCalledWith(
      'm', 'x', { relationship: 'Stepfather', family_emails: false });
    expect(dialogRef.close).toHaveBeenCalledWith(true);
  });

  it('edit turns the session notes on or off, starting from what is saved', () => {
    const c = build({ mode: 'edit', familyId: 'm', guardian: { ...will, email: 'w@example.com', family_emails: true } });
    expect(c.form.value.family_emails).toBe(true);
    expect(text()).not.toContain('no email address');
    c.form.patchValue({ family_emails: false });
    c.confirm();
    expect(contactService.updateGuardian).toHaveBeenCalledWith('m', 'x', { relationship: 'Father', family_emails: false });
  });

  it('warns that someone without an email address cannot be sent the notes yet', () => {
    build({ mode: 'edit', familyId: 'm', guardian: will });
    expect(text()).toContain('Will King has no email address yet');
  });

  it('remove unlinks and says the contact is kept', () => {
    const c = build({ mode: 'remove', familyId: 'm', guardian: will });
    expect(text()).toContain('Their contact is kept.');
    c.confirm();
    expect(contactService.removeGuardian).toHaveBeenCalledWith('m', 'x');
  });

  it('cancel changes nothing', () => {
    build({ mode: 'remove', familyId: 'm', guardian: will }).cancel();
    expect(dialogRef.close).toHaveBeenCalledWith(false);
    expect(contactService.removeGuardian).not.toHaveBeenCalled();
  });
});
