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
  });

  describe('add', () => {
    const data: GuardianDialogData = { mode: 'add', familyId: 'm' };

    it('adds a new person', () => {
      const c = build(data);
      c.form.patchValue({ first_name: 'Will', email: 'w@example.com', relationship: 'Father' });
      c.confirm();
      expect(contactService.addGuardian).toHaveBeenCalledWith('m', {
        first_name: 'Will', last_name: '', email: 'w@example.com', phone_number: '', relationship: 'Father',
      });
      expect(dialogRef.close).toHaveBeenCalledWith(true);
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
      expect(contactService.addGuardian).toHaveBeenCalledWith('m', { contact_id: 'o', relationship: 'Aunt' });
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

  it('edit changes the relationship', () => {
    const c = build({ mode: 'edit', familyId: 'm', guardian: will });
    expect(text()).toContain('Will King');
    expect(contactService.getContactsSummary).not.toHaveBeenCalled();
    c.form.patchValue({ relationship: 'Stepfather' });
    c.confirm();
    expect(contactService.updateGuardian).toHaveBeenCalledWith('m', 'x', { relationship: 'Stepfather' });
    expect(dialogRef.close).toHaveBeenCalledWith(true);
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
