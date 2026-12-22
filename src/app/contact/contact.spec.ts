import { TestBed } from '@angular/core/testing';
import { defer, of, throwError } from 'rxjs';
import { FormArray, FormGroup } from '@angular/forms';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { Contact } from './contact';
import { ContactService } from '../services/contact.service';
import { StudentService } from '../services/student.service';
import { NoteService } from '../services/note.service';
import { AuthService } from '../services/auth.service';
import { Contact as ContactModel } from '../models/contact.model';
import { Student } from '../models/student.model';
import { Note } from '../models/note.model';
import { StudentSessionsDialog } from '../student-sessions-dialog/student-sessions-dialog';
import { DeleteContactDialog } from '../delete-contact-dialog/delete-contact-dialog';
import { ManageScheduleDialog } from '../manage-schedule-dialog/manage-schedule-dialog';
import { BillingService } from '../services/billing.service';
import { BillingCycle } from '../enums/billing-cycle.enum';
import { Service } from '../enums/service.enum';
import { Weekday } from '../enums/weekday.enum';
import { StudentStatus } from '../enums/student-status.enum';
import { StaffStatus } from '../enums/staff-status.enum';
import { ScheduleService } from '../services/schedule.service';
import { SessionsService } from '../services/sessions.service';
import { SessionType } from '../enums/session-type.enum';
import { SessionStatus } from '../enums/session-status.enum';
import { ReminderService } from '../services/reminder.service';
import { EmailService } from '../services/email.service';
import { DocumentService } from '../services/document.service';
import { PackageService } from '../services/package.service';
import { TEST_CATALOG_ROWS } from '../../testing/package-catalog.fixture';

const fullContact = (over: Partial<ContactModel> = {}): ContactModel =>
  ({
    id: 'c-1',
    first_name: 'Ada',
    last_name: 'Lovelace',
    email: 'ada@example.com',
    phone_number: '1234567890',
    service: Service.TUTORING,
    status: StudentStatus.ACTIVE_STUDENT,
    user_group: '',
    user_profile_created: false,
    availability: [{ days: ['MONDAY'], start_time: '09:00', end_time: '10:00' }],
    ...over,
  }) as ContactModel;

const packageServiceStub = { getPackages: () => of(TEST_CATALOG_ROWS) };

describe('Contact', () => {
  let isAdmin: boolean;
  let afterClosed: unknown;
  const contactService = {
    getContact: jest.fn(),
    getContacts: jest.fn(),
    getStaff: jest.fn(),
    updateContact: jest.fn(),
    getGuardians: jest.fn(() => of([])),
    updateOwnAvailability: jest.fn(),
    adminCreateUser: jest.fn(),
    adminDeleteUser: jest.fn(),
    adminUpdateUserGroup: jest.fn(),
  };
  const studentService = {
    getStudentsByContact: jest.fn(),
    getStudentsByTutor: jest.fn(),
    createStudent: jest.fn(),
    updateStudent: jest.fn(),
    deleteStudent: jest.fn(),
  };
  const noteService = {
    getNotesByRecipient: jest.fn(),
    createNote: jest.fn(),
    updateNote: jest.fn(),
    deleteNote: jest.fn(),
  };
  let isSupportStaff: boolean;
  const authService = {
    isAdmin: () => isAdmin,
    isSupportStaff: () => isSupportStaff,
    contact: () => ({ id: 'me', first_name: 'Admin' }),
  };
  const dialog = { open: jest.fn(() => ({ afterClosed: () => of(afterClosed) })) };
  const router = { navigate: jest.fn() };
  const scheduleService = {
    scheduleSummary: jest.fn().mockReturnValue([]),
    deleteFuturePendingSessions: jest.fn(() => of(0)),
    resolveDef: jest.fn(),
  };
  const sessionsService = { getAllSessions: jest.fn(), getScheduledMakeup: jest.fn(), getSessionsByStudent: jest.fn() };
  const billingService = {
    getBillingRecordsByContact: jest.fn(),
    upsertBillingRecord: jest.fn(),
  };
  // The template's section child components inject these at construction —
  // TestBed.createComponent instantiates children even without detectChanges.
  const reminderService = { getReminders: jest.fn(() => of([])) };
  const emailService = { getEmailsForContact: jest.fn(() => of([])), getOriginalUrl: jest.fn(() => of({ url: '' })) };
  const documentService = { getDocumentsForContact: jest.fn(() => of([])) };

  const defaults = () => {
    contactService.getContact.mockReturnValue(of([fullContact()]));
    contactService.getContacts.mockReturnValue(of([]));
    contactService.getStaff.mockReturnValue(of([]));
    studentService.getStudentsByContact.mockReturnValue(of([]));
    studentService.getStudentsByTutor.mockReturnValue(of([]));
    noteService.getNotesByRecipient.mockReturnValue(of([]));
    contactService.updateContact.mockReturnValue(of({} as ContactModel));
    billingService.getBillingRecordsByContact.mockReturnValue(of([]));
    billingService.upsertBillingRecord.mockReturnValue(of({}));
    sessionsService.getAllSessions.mockReturnValue(of([]));
    sessionsService.getScheduledMakeup.mockReturnValue(of(new Map<string, number>()));
    sessionsService.getSessionsByStudent.mockReturnValue(of([]));
  };

  const build = (id = 'c-1'): Contact => {
    TestBed.configureTestingModule({
      imports: [Contact],
      providers: [
        { provide: ContactService, useValue: contactService },
        { provide: StudentService, useValue: studentService },
        { provide: NoteService, useValue: noteService },
        { provide: AuthService, useValue: authService },
        { provide: MatDialog, useValue: dialog },
        { provide: Router, useValue: router },
        { provide: ScheduleService, useValue: scheduleService },
        { provide: BillingService, useValue: billingService },
        { provide: ReminderService, useValue: reminderService },
        { provide: EmailService, useValue: emailService },
        { provide: DocumentService, useValue: documentService },
        { provide: PackageService, useValue: packageServiceStub },
        { provide: SessionsService, useValue: sessionsService },
      ],
    });
    const c = TestBed.createComponent(Contact).componentInstance;
    c.id = id;
    return c;
  };

  const form = (c: Contact): FormGroup =>
    (c as unknown as { contactForm: FormGroup }).contactForm;
  const notes = (c: Contact): FormArray =>
    (c as unknown as { notes: FormArray }).notes;
  const students = (c: Contact): Student[] =>
    (c as unknown as { students: Student[] }).students;

  beforeEach(() => {
    isAdmin = true;
    isSupportStaff = false;
    afterClosed = false;
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    defaults();
  });

  it('loads contact, students, notes, tutors and roster on init', () => {
    contactService.getStaff.mockReturnValue(
      of([
        {
          id: 't-1',
          first_name: 'Tess',
          last_name: 'Coach',
          status: StaffStatus.ACTIVE_STAFF,
          currently_accepting_students: true,
          service: Service.HIRING,
        },
        { id: 't-2', status: StudentStatus.ACTIVE_STUDENT }, // filtered out
      ]),
    );
    studentService.getStudentsByContact.mockReturnValue(
      of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT }]),
    );
    studentService.getStudentsByTutor.mockReturnValue(
      of([
        { id: 's-9', status: StudentStatus.ACTIVE_STUDENT },
        { id: 's-10', status: StudentStatus.PAST_STUDENT }, // off the current roster
      ]),
    );
    noteService.getNotesByRecipient.mockReturnValue(
      of([
        { id: 'n-1', date_time: '2026-01-01T00:00:00Z' },
        { id: 'n-2', date_time: '2026-02-01T00:00:00Z' },
      ]),
    );

    const c = build();
    c.ngOnInit();

    expect(form(c).controls['first_name'].value).toBe('Ada');
    expect(students(c).length).toBe(1);
    // Notes sorted newest-first.
    expect(notes(c).at(0).value.id).toBe('n-2');
    expect((c as unknown as { tutors: unknown[] }).tutors).toHaveLength(1);
    // A parent (tutoring) contact never fires the tutor-roster fetch.
    expect(studentService.getStudentsByTutor).not.toHaveBeenCalled();
  });

  it('excludes non-tutor staff from the assignment dropdown', () => {
    contactService.getStaff.mockReturnValue(
      of([
        { id: 't-1', first_name: 'Tess', status: 'Staff', currently_accepting_students: true, service: Service.HIRING },
        { id: 't-2', first_name: 'Adm', status: 'Staff', currently_accepting_students: true, is_tutor: false, service: Service.HIRING },
      ]),
    );
    const c = build();
    c.ngOnInit();
    expect((c as unknown as { tutors: { id: string }[] }).tutors.map(t => t.id)).toEqual(['t-1']);
  });

  it('defaults the is_tutor checkbox to true when the flag is absent', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.HIRING, is_tutor: undefined })]),
    );
    const c = build();
    c.ngOnInit();
    expect(form(c).controls['is_tutor'].value).toBe(true);
  });

  it('offers every group with a display label', () => {
    const c = build();
    expect((c as unknown as { groupOptions: { value: string; label: string }[] }).groupOptions).toEqual([
      { value: 'Admins', label: 'Admin' },
      { value: 'Tutors', label: 'Tutor' },
      { value: 'LeadTutors', label: 'Lead Tutor' },
      { value: 'HeadTutors', label: 'Head Tutor' },
      { value: 'SupportStaff', label: 'Support Staff' },
    ]);
  });

  it('picking the Support Staff group unticks the tutor flag and capacity', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.HIRING, is_tutor: true, currently_accepting_students: true })]),
    );
    const c = build();
    c.ngOnInit();
    expect(form(c).controls['is_tutor'].value).toBe(true);
    form(c).controls['user_group'].setValue('SupportStaff');
    expect(form(c).controls['is_tutor'].value).toBe(false);
    expect(form(c).controls['currently_accepting_students'].value).toBe(false);
    // Any other group leaves the flags alone.
    form(c).controls['is_tutor'].setValue(true);
    form(c).controls['user_group'].setValue('Tutors');
    expect(form(c).controls['is_tutor'].value).toBe(true);
  });

  it('a support-staff user sees their own page without a roster, staff list or make-up tallies', () => {
    isAdmin = false;
    isSupportStaff = true;
    contactService.getContact.mockReturnValue(
      of([fullContact({ id: 'me', service: Service.HIRING, user_group: 'SupportStaff' })]),
    );
    const c = build('me');
    c.ngOnInit();
    expect(studentService.getStudentsByTutor).not.toHaveBeenCalled();
    expect(contactService.getStaff).not.toHaveBeenCalled();
    expect(sessionsService.getScheduledMakeup).not.toHaveBeenCalled();
  });

  it('loads a stored is_tutor=false into the checkbox', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.HIRING, is_tutor: false })]),
    );
    const c = build();
    c.ngOnInit();
    expect(form(c).controls['is_tutor'].value).toBe(false);
  });

  it('loads the tutor roster only for a staff (hiring) contact', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.HIRING })]),
    );
    studentService.getStudentsByTutor.mockReturnValue(
      of([
        { id: 's-9', status: StudentStatus.ACTIVE_STUDENT },
        { id: 's-10', status: StudentStatus.PAST_STUDENT }, // off the current roster
      ]),
    );

    const c = build();
    c.ngOnInit();

    expect(studentService.getStudentsByTutor).toHaveBeenCalledWith('c-1');
    expect(
      (c as unknown as { rosterDataSource: { data: unknown[] } }).rosterDataSource.data,
    ).toHaveLength(1);
  });

  it('offers staff statuses for hiring contacts (Staff labeled Active Staff)', () => {
    const c = build();
    const options = (c as unknown as { staffStatusOptions: string[] }).staffStatusOptions;
    expect(options).toEqual([
      'Staff', 'Former Staff', 'Onboarding', 'MIA',
      'Inquiry submitted', 'Declined offer', 'BTC not Pursuing',
    ]);
    const label = (c as unknown as { staffStatusLabel: (s: string) => string })
      .staffStatusLabel;
    expect(label('Staff')).toBe('Active Staff');
    expect(label('Former Staff')).toBe('Former Staff');
  });

  it('offers the four services in menu order', () => {
    const c = build();
    expect((c as unknown as { serviceOptions: string[] }).serviceOptions)
      .toEqual(['Tutoring', 'Hiring', 'Employment Inquiry', 'Newsletter']);
  });

  it('does not fire the tutor-roster fetch for an employment inquiry', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.EMPLOYMENT_INQUIRY, status: 'Inquiry submitted' })]),
    );
    const c = build();
    c.ngOnInit();
    // Roster is staff-only; inquiries also keep their pipeline status intact.
    expect(studentService.getStudentsByTutor).not.toHaveBeenCalled();
    expect(form(c).controls['status'].value).toBe('Inquiry submitted');
  });

  it('offers parent statuses for tutoring contacts', () => {
    const c = build();
    const options = (c as unknown as { parentStatusOptions: string[] }).parentStatusOptions;
    expect(options).toEqual(['Active Client', 'Former Client', 'MIA', 'Declined Services']);
  });

  it('disables restricted fields for a non-admin', () => {
    isAdmin = false;
    const c = build();
    c.ngOnInit();
    expect(form(c).controls['service'].disabled).toBe(true);
    expect(form(c).controls['user_group'].disabled).toBe(true);
  });

  it('skips the family-students load for a non-admin and clears its spinner', () => {
    isAdmin = false;
    const c = build();
    c.ngOnInit();
    expect(studentService.getStudentsByContact).not.toHaveBeenCalled();
    expect((c as unknown as { studentsLoading: boolean }).studentsLoading).toBe(
      false,
    );
  });

  it('neither fetches nor shows notes for a non-admin', () => {
    isAdmin = false;
    noteService.getNotesByRecipient.mockClear();
    const c = build();
    c.ngOnInit();
    expect(noteService.getNotesByRecipient).not.toHaveBeenCalled();
    expect((c as unknown as { notesLoading: boolean }).notesLoading).toBe(false);
  });

  it.each([
    [true, true],
    [false, false],
  ])('renders the Notes section only for an admin (admin: %s)', (admin, shown) => {
    isAdmin = admin;
    build();
    const fixture = TestBed.createComponent(Contact);
    fixture.componentInstance.id = 'c-1';
    fixture.detectChanges();
    const section = (fixture.nativeElement as HTMLElement).querySelector('.contact-notes');
    expect(section !== null).toBe(shown);
  });

  it('fetches the notes of the contact for an admin', () => {
    noteService.getNotesByRecipient.mockClear();
    const c = build();
    c.ngOnInit();
    expect(noteService.getNotesByRecipient).toHaveBeenCalledTimes(1);
  });

  it('swallows a contact load error', () => {
    contactService.getContact.mockReturnValue(throwError(() => new Error('x')));
    const c = build();
    expect(() => c.ngOnInit()).not.toThrow();
  });

  it('swallows a staff (tutors) load error', () => {
    contactService.getStaff.mockReturnValue(throwError(() => new Error('x')));
    const c = build();
    c.ngOnInit();
    expect((c as unknown as { tutors: unknown[] }).tutors).toEqual([]);
  });

  it('initializes form defaults, validators and view state', () => {
    const c = build();
    const f = form(c);
    const ci = c as unknown as Record<string, unknown>;

    for (const key of [
      'id', 'first_name', 'last_name', 'email', 'phone_number', 'service', 'status',
      'address_line1', 'address_line2', 'city', 'state', 'zip',
      'billing_cycle', 'special_circumstance',
      'inquiry_note_from_parent', 'scholarship_name', 'title',
      'zoom_link', 'user_group',
    ]) {
      expect(f.controls[key].value).toBe('');
    }
    for (const key of [
      'cc_authorization_received', 'twenty_five_deducted', 'twenty_five_received',
      'scholarship_student', 'currently_accepting_students', 'user_profile_created',
      'exclude_bulk_email',
    ]) {
      expect(f.controls[key].value).toBe(false);
    }
    expect(f.controls['hourly_rate'].value).toBe(0);

    // Required + format validators (kills mutants that drop the validator array).
    f.controls['id'].setValue('');
    f.controls['first_name'].setValue('');
    f.controls['service'].setValue('');
    expect(f.controls['id'].hasError('required')).toBe(true);
    // Names are optional — newsletter signups have only an email address.
    expect(f.controls['first_name'].valid).toBe(true);
    expect(f.controls['service'].hasError('required')).toBe(true);
    // Email is optional (website inquiries may have none) but must be valid when present.
    f.controls['email'].setValue('');
    expect(f.controls['email'].valid).toBe(true);
    f.controls['email'].setValue('not-an-email');
    expect(f.controls['email'].hasError('email')).toBe(true);
    f.controls['phone_number'].setValue('123');
    expect(f.controls['phone_number'].hasError('phoneNumber')).toBe(true);

    // Class-field default state.
    expect(ci['contactLoading']).toBe(true);
    expect(ci['studentsLoading']).toBe(true);
    expect(ci['notesLoading']).toBe(true);
    expect(ci['accountCreated']).toBe(false);
    expect(ci['accountError']).toBe(false);
    expect(ci['accountLoading']).toBe(false);
    expect(ci['notesEditIndex']).toBe(-1);
    expect(ci['updatedSuccessfully']).toBe(false);
    expect(ci['updateError']).toBe(false);
    expect(ci['rosterColumns']).toEqual(['name', 'status', 'package', 'make_up_minutes', 'scholarship']);
  });

  it('normalizes legacy parent statuses at hydration (self-healing)', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.TUTORING, status: 'Past Student' })]),
    );
    const c = build();
    c.ngOnInit();
    expect(form(c).controls['status'].value).toBe('Former Client');
  });

  it('leaves staff statuses untouched at hydration', () => {
    contactService.getContact.mockReturnValue(
      of([fullContact({ service: Service.HIRING, status: 'Onboarding' })]),
    );
    const c = build();
    c.ngOnInit();
    // 'Onboarding' is a VALID staff status — only Tutoring contacts normalize.
    expect(form(c).controls['status'].value).toBe('Onboarding');
  });

  describe('billing cycle', () => {
    it('offers Monthly, Semi-monthly and Weekly with labels, and no Custom', () => {
      const c = build();
      expect((c as unknown as { billingCycleOptions: { value: string; label: string }[] }).billingCycleOptions)
        .toEqual([
          { value: 'monthly', label: 'Monthly' },
          { value: 'semi_monthly', label: 'Semi-monthly' },
          { value: 'weekly', label: 'Weekly' },
        ]);
    });

    it('requires the weekday only while the cycle is weekly', () => {
      const c = build();
      c.ngOnInit();
      const f = form(c);
      expect(f.controls['billing_weekday'].valid).toBe(true);
      f.controls['billing_cycle'].setValue('weekly');
      expect(f.controls['billing_weekday'].valid).toBe(false);
      expect(f.valid).toBe(false);
      f.controls['billing_weekday'].setValue('FRIDAY');
      expect(f.valid).toBe(true);
      f.controls['billing_cycle'].setValue('monthly');
      f.controls['billing_weekday'].setValue('');
      expect(f.valid).toBe(true);
    });

    it('refuses to save a weekly family without a weekday, then saves it with one', () => {
      const c = build();
      c.ngOnInit();
      const f = form(c);
      f.controls['billing_cycle'].setValue('weekly');
      c.updateContact();
      expect(contactService.updateContact).not.toHaveBeenCalled();
      expect((c as unknown as { updateInvalid: boolean }).updateInvalid).toBe(true);
      f.controls['billing_weekday'].setValue('FRIDAY');
      c.updateContact();
      expect(contactService.updateContact).toHaveBeenCalledWith(
        expect.objectContaining({ billing_cycle: 'weekly', billing_weekday: 'FRIDAY' }),
      );
    });

    it('loads the stored weekday', () => {
      contactService.getContact.mockReturnValue(of([fullContact({ billing_cycle: BillingCycle.WEEKLY, billing_weekday: 'MONDAY' })]));
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['billing_weekday'].value).toBe('MONDAY');
      expect(form(c).valid).toBe(true);
    });
  });

  it('populates every form field from a loaded contact', () => {
    const rich = fullContact({
      first_name: 'Ada', last_name: 'Lovelace', email: 'ada@x.com', phone_number: '1234567890',
      service: Service.HIRING, status: StaffStatus.ACTIVE_STAFF, billing_cycle: 'monthly',
      cc_authorization_received: true, twenty_five_deducted: true, special_circumstance: 'note',
      scholarship_state: 'TX', invoice_Month: 'July', invoice_number: 'INV-1',
      inquiry_note_from_parent: 'hello', scholarship_name: 'Sch', title: 'Mr',
      currently_accepting_students: true, zoom_link: 'http://z', hourly_rate: 42,
      hire_type: '1099',
      user_profile_created: true, user_group: 'Tutors', twenty_five_received: true,
      scholarship_student: true, exclude_bulk_email: true,
      availability: [{ days: ['MONDAY'], start_time: '09:00', end_time: '10:00' }],
    });
    contactService.getContact.mockReturnValue(of([rich]));
    const c = build();
    c.ngOnInit();
    const f = form(c);

    expect(f.controls['first_name'].value).toBe('Ada');
    expect(f.controls['last_name'].value).toBe('Lovelace');
    expect(f.controls['email'].value).toBe('ada@x.com');
    expect(f.controls['phone_number'].value).toBe('1234567890');
    expect(f.controls['billing_cycle'].value).toBe('monthly');
    expect(f.controls['cc_authorization_received'].value).toBe(true);
    expect(f.controls['exclude_bulk_email'].value).toBe(true);
    expect(f.controls['twenty_five_deducted'].value).toBe(true);
    expect(f.controls['special_circumstance'].value).toBe('note');
    // The month-scoped scholarship fields moved to ContactScholarshipSection
    // (month-keyed records) — the contact form no longer carries them.
    expect(f.controls['scholarship_state']).toBeUndefined();
    expect(f.controls['invoice_Month']).toBeUndefined();
    expect(f.controls['invoice_number']).toBeUndefined();
    expect(f.controls['inquiry_note_from_parent'].value).toBe('hello');
    expect(f.controls['scholarship_name'].value).toBe('Sch');
    expect(f.controls['title'].value).toBe('Mr');
    expect(f.controls['currently_accepting_students'].value).toBe(true);
    expect(f.controls['zoom_link'].value).toBe('http://z');
    expect(f.controls['hourly_rate'].value).toBe(42);
    expect(f.controls['hire_type'].value).toBe('1099');
    expect(f.controls['user_group'].value).toBe('Tutors');
    expect(f.controls['twenty_five_received'].value).toBe(true);
    expect(f.controls['scholarship_student'].value).toBe(true);
    expect((c as unknown as { availabilityBlocks: { length: number } }).availabilityBlocks.length).toBe(1);
  });

  describe('availability blocks', () => {
    it('adds and removes blocks', () => {
      const c = build();
      const blocks = (c as unknown as { availabilityBlocks: FormArray }).availabilityBlocks;
      c.addAvailabilityBlock();
      expect(blocks.length).toBe(1);
      expect(form(c).dirty).toBe(true);
      c.removeAvailabilityBlockAt(0);
      expect(blocks.length).toBe(0);
    });

    it('builds half-hour time options from 6am to 11:30pm, then the end of the day', () => {
      const c = build();
      const options = (c as unknown as { timeOptions: { value: string; label: string }[] }).timeOptions;
      expect(options[0]).toEqual({ value: '06:00', label: '6:00 AM' });
      expect(options.at(-2)).toEqual({ value: '23:30', label: '11:30 PM' });
      expect(options.at(-1)).toEqual({ value: '23:59', label: '11:59 PM' });
    });
  });

  describe('a tutor changes their own availability (client 2026-11-26)', () => {
    const view = (c: Contact) => c as unknown as {
      availabilityBlocks: FormArray;
      availabilityError: string;
      updatedSuccessfully: boolean;
      updateError: boolean;
      loadedContact: ContactModel;
    };
    const stored = [{ days: [Weekday.MONDAY], start_time: '16:00', end_time: '20:00' }];
    const asTutor = (): Contact => {
      isAdmin = false;
      contactService.getContact.mockReturnValue(
        of([fullContact({ id: 'me', service: Service.HIRING, user_group: 'Tutors', availability: stored })]),
      );
      const c = build('me');
      c.ngOnInit();
      return c;
    };

    beforeEach(() => {
      jest.useFakeTimers();
      contactService.updateOwnAvailability.mockReset();
      contactService.updateContact.mockReset();
    });
    afterEach(() => jest.useRealTimers());

    it('every field but the availability is read-only on their own page', () => {
      const c = asTutor();
      const controls = form(c).controls;
      for (const [name, control] of Object.entries(controls)) {
        expect([name, control.disabled]).toEqual([name, name !== 'availability']);
      }
      expect(Object.keys(form(c).value)).toEqual(['availability']);
      expect(view(c).availabilityBlocks.enabled).toBe(true);
    });

    it('an admin keeps every field editable', () => {
      contactService.getContact.mockReturnValue(of([fullContact({ service: Service.HIRING })]));
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['first_name'].enabled).toBe(true);
      expect(form(c).controls['zoom_link'].enabled).toBe(true);
      expect(form(c).controls['availability'].enabled).toBe(true);
    });

    it('saves ONLY the availability through its own route and flashes Saved', () => {
      const c = asTutor();
      c.addAvailabilityBlock();
      view(c).availabilityBlocks.at(1).setValue(
        { days: [Weekday.TUESDAY, Weekday.THURSDAY], start_time: '21:00', end_time: '23:59' });
      const sent = [...stored, { days: [Weekday.TUESDAY, Weekday.THURSDAY], start_time: '21:00', end_time: '23:59' }];
      contactService.updateOwnAvailability.mockReturnValue(of({ id: 'me', availability: sent }));

      c.updateContact();

      expect(contactService.updateOwnAvailability).toHaveBeenCalledTimes(1);
      expect(contactService.updateOwnAvailability).toHaveBeenCalledWith(sent);
      // The full contact update is an admin's: never called for a tutor.
      expect(contactService.updateContact).not.toHaveBeenCalled();
      expect(view(c).updatedSuccessfully).toBe(true);
      expect(view(c).availabilityError).toBe('');
      expect(form(c).pristine).toBe(true);
      expect(form(c).untouched).toBe(true);
      jest.advanceTimersByTime(999);
      expect(view(c).updatedSuccessfully).toBe(true);
      jest.advanceTimersByTime(1);
      expect(view(c).updatedSuccessfully).toBe(false);
    });

    it('Discard after a save returns to what was just saved', () => {
      const c = asTutor();
      const next = [{ days: [Weekday.FRIDAY], start_time: '09:00', end_time: '12:00' }];
      view(c).availabilityBlocks.at(0).setValue(next[0]);
      contactService.updateOwnAvailability.mockReturnValue(of({ id: 'me', availability: next }));
      c.updateContact();
      expect(view(c).loadedContact.availability).toEqual(next);
      // The rest of the loaded record is kept.
      expect(view(c).loadedContact.id).toBe('me');
      c.removeAvailabilityBlockAt(0);
      c.discardContactChanges();
      expect(view(c).availabilityBlocks.getRawValue()).toEqual(next);
    });

    it('clearing every block saves an empty list', () => {
      const c = asTutor();
      c.removeAvailabilityBlockAt(0);
      contactService.updateOwnAvailability.mockReturnValue(of({ id: 'me', availability: [] }));
      c.updateContact();
      expect(contactService.updateOwnAvailability).toHaveBeenCalledWith([]);
      expect(view(c).updatedSuccessfully).toBe(true);
    });

    it.each([
      ['an end before the start', { days: [Weekday.MONDAY], start_time: '18:00', end_time: '17:00' },
        'Availability 1 must start before it ends.'],
      ['no weekday', { days: [], start_time: '16:00', end_time: '17:00' },
        'Availability 1 needs at least one weekday.'],
      ['a missing time', { days: [Weekday.MONDAY], start_time: '16:00', end_time: '' },
        'Availability 1 needs a start and an end time.'],
    ])('refuses %s before calling the service, and says why', (_name, block, message) => {
      const c = asTutor();
      view(c).availabilityBlocks.at(0).setValue(block);
      c.updateContact();
      expect(contactService.updateOwnAvailability).not.toHaveBeenCalled();
      expect(view(c).availabilityError).toBe(message);
      expect(view(c).availabilityBlocks.at(0).touched).toBe(true);
      expect(view(c).updatedSuccessfully).toBe(false);
    });

    it('a corrected block clears the message on the next save', () => {
      const c = asTutor();
      view(c).availabilityBlocks.at(0).setValue({ days: [Weekday.MONDAY], start_time: '18:00', end_time: '17:00' });
      c.updateContact();
      expect(view(c).availabilityError).not.toBe('');
      view(c).availabilityBlocks.at(0).setValue(stored[0]);
      contactService.updateOwnAvailability.mockReturnValue(of({ id: 'me', availability: stored }));
      c.updateContact();
      expect(view(c).availabilityError).toBe('');
    });

    it('removing a block clears a shown message', () => {
      const c = asTutor();
      view(c).availabilityBlocks.at(0).setValue({ days: [], start_time: '16:00', end_time: '17:00' });
      c.updateContact();
      expect(view(c).availabilityError).not.toBe('');
      c.removeAvailabilityBlockAt(0);
      expect(view(c).availabilityError).toBe('');
    });

    it('shows the service message when the save is refused, and keeps the edit', () => {
      const c = asTutor();
      form(c).markAsDirty();
      contactService.updateOwnAvailability.mockReturnValue(
        throwError(() => ({ error: { message: 'Availability 1 must start before it ends.' } })));
      c.updateContact();
      expect(view(c).availabilityError).toBe('Availability 1 must start before it ends.');
      expect(view(c).updatedSuccessfully).toBe(false);
      expect(form(c).dirty).toBe(true);
    });

    it('falls back to a plain message when the service gives none', () => {
      const c = asTutor();
      contactService.updateOwnAvailability.mockReturnValue(throwError(() => new Error('offline')));
      c.updateContact();
      expect(view(c).availabilityError).toBe('Your availability could not be saved. Please try again.');
    });

    it('an admin save still uses the full contact update', () => {
      contactService.getContact.mockReturnValue(of([fullContact({ service: Service.HIRING, availability: stored })]));
      const c = build();
      c.ngOnInit();
      contactService.updateContact.mockReturnValue(of({} as ContactModel));
      c.updateContact();
      expect(contactService.updateContact).toHaveBeenCalledTimes(1);
      expect(contactService.updateOwnAvailability).not.toHaveBeenCalled();
    });
  });

  describe('notes', () => {
    const seedNote = (c: Contact) => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([{ id: 'n-1', message: 'hi' } as Note]),
      );
      c.ngOnInit();
    };

    it('sets the edit index', () => {
      const c = build();
      c.setNotesEditIndex(2);
      expect((c as unknown as { notesEditIndex: number }).notesEditIndex).toBe(2);
    });

    it('deletes a note', () => {
      const c = build();
      seedNote(c);
      noteService.deleteNote.mockReturnValue(of({ message: 'deleted' }));
      c.deleteNoteAt(0);
      expect(noteService.deleteNote).toHaveBeenCalledWith('n-1');
      expect(notes(c).length).toBe(0);
    });

    it('saves a backdated note with the date and time the user picked', () => {
      const c = build();
      noteService.getNotesByRecipient.mockReturnValue(
        of([{ id: 'n-1', message: 'Sent follow up text', date_time: new Date(2026, 10, 9, 16, 30).toISOString() } as Note]),
      );
      c.ngOnInit();
      c.setNotesEditIndex(0);
      notes(c).at(0).get('note_date')!.setValue(new Date(2026, 10, 8));
      notes(c).at(0).get('note_time')!.setValue(new Date(2026, 10, 9, 16, 30));
      noteService.updateNote.mockReturnValue(of({ id: 'n-1' } as Note));
      c.saveNoteAt(0);
      const sent = noteService.updateNote.mock.calls.at(-1)![0] as Note & Record<string, unknown>;
      expect(sent.date_time).toBe(new Date(2026, 10, 8, 16, 30).toISOString());
      expect(sent['note_date']).toBeUndefined();
      expect(sent['note_time']).toBeUndefined();
    });

    it('saves a note', () => {
      const c = build();
      seedNote(c);
      noteService.updateNote.mockReturnValue(of({ id: 'n-1' } as Note));
      c.saveNoteAt(0);
      expect(noteService.updateNote).toHaveBeenCalled();
      expect((c as unknown as { notesEditIndex: number }).notesEditIndex).toBe(-1);
    });

    it('adds a local-only note at the top and opens it for editing', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      // Nothing persists until save — abandoning can't strand a blank note.
      expect(noteService.createNote).not.toHaveBeenCalled();
      expect(String(notes(c).at(0).value.id)).toMatch(/^local-/);
      expect((c as unknown as { notesEditIndex: number }).notesEditIndex).toBe(0);
    });

    it('persists a new note only on save, adopting the server id', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      notes(c).at(0).get('message')!.setValue('typed note');
      noteService.createNote.mockReturnValue(of({ id: 'n-new', message: 'ok' }));
      c.saveNoteAt(0);
      const sent = noteService.createNote.mock.calls[0][0] as Note;
      expect(sent.message).toBe('typed note');
      expect('id' in sent).toBe(false); // the server assigns the real id
      // In date-sort mode the form holds order: null — the schema rejects
      // null, so the create payload must omit the key entirely.
      expect('order' in sent).toBe(false);
      expect(notes(c).at(0).get('id')!.value).toBe('n-new');
      expect((c as unknown as { notesEditIndex: number }).notesEditIndex).toBe(-1);
    });

    it('surfaces a failed first save instead of silently swallowing it', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      notes(c).at(0).get('message')!.setValue('m');
      noteService.createNote.mockReturnValue(throwError(() => new Error('500')));
      c.saveNoteAt(0);
      expect((c as unknown as { noteSaveFailed: boolean }).noteSaveFailed).toBe(true);
      // A successful retry clears the error.
      noteService.createNote.mockReturnValue(of({ id: 'n-new' }));
      c.saveNoteAt(0);
      expect((c as unknown as { noteSaveFailed: boolean }).noteSaveFailed).toBe(false);
    });

    it('refuses to save an empty note', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      notes(c).at(0).get('message')!.setValue('   ');
      c.saveNoteAt(0);
      expect(noteService.createNote).not.toHaveBeenCalled();
      expect(noteService.updateNote).not.toHaveBeenCalled();
      expect((c as unknown as { noteEmptyError: boolean }).noteEmptyError).toBe(true);
      // Typing something and saving clears the error.
      notes(c).at(0).get('message')!.setValue('real message');
      noteService.createNote.mockReturnValue(of({ id: 'n-new' }));
      c.saveNoteAt(0);
      expect((c as unknown as { noteEmptyError: boolean }).noteEmptyError).toBe(false);
    });

    it('refuses to blank an existing note on save', () => {
      const c = build();
      seedNote(c);
      notes(c).at(0).get('message')!.setValue('');
      c.saveNoteAt(0);
      expect(noteService.updateNote).not.toHaveBeenCalled();
      expect((c as unknown as { noteEmptyError: boolean }).noteEmptyError).toBe(true);
    });

    it('deletes an unsaved local note without touching the server', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      c.deleteNoteAt(0);
      expect(noteService.deleteNote).not.toHaveBeenCalled();
      expect(notes(c).length).toBe(0);
    });

    it('serializes the edited date back to an ISO string on save', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([{ id: 'a', date_time: '2026-01-01T00:00:00Z', message: 'hi' } as Note]),
      );
      noteService.updateNote.mockReturnValue(of({ id: 'a' } as Note));
      const c = build();
      c.ngOnInit();
      c.saveNoteAt(0); // the control holds a Date; save must send a string
      expect(typeof noteService.updateNote.mock.calls[0][0].date_time).toBe('string');
    });

    it('uses no order for a new note in date mode', () => {
      const c = build(); // no existing notes → date mode
      c.ngOnInit();
      c.addNote();
      expect(notes(c).at(0).get('order')!.value).toBeNull();
    });
  });

  describe('notes ordering', () => {
    const ids = (c: Contact) => notes(c).controls.map(ct => ct.get('id')!.value);

    it('sorts by manual order when every note has one', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-01-01', order: 2 },
          { id: 'b', date_time: '2026-03-01', order: 0 },
          { id: 'c', date_time: '2026-02-01', order: 1 },
        ] as Note[]),
      );
      const c = build();
      c.ngOnInit();
      expect(ids(c)).toEqual(['b', 'c', 'a']);
      expect(c.notesHaveManualOrder).toBe(true);
    });

    it('falls back to date order when any note lacks an order', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-01-01', order: 0 },
          { id: 'b', date_time: '2026-03-01' }, // no order
        ] as Note[]),
      );
      const c = build();
      c.ngOnInit();
      expect(ids(c)).toEqual(['b', 'a']); // newest first
      expect(c.notesHaveManualOrder).toBe(false);
    });

    it('reorders by drag, assigns a contiguous order, and persists every note', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-03-01' },
          { id: 'b', date_time: '2026-01-01' },
        ] as Note[]),
      );
      noteService.updateNote.mockReturnValue(of({} as Note));
      const c = build();
      c.ngOnInit();
      c.dropNote({ previousIndex: 1, currentIndex: 0 } as never);
      expect(ids(c)).toEqual(['b', 'a']);
      expect(notes(c).controls.map(ct => ct.get('order')!.value)).toEqual([0, 1]);
      expect(noteService.updateNote).toHaveBeenCalledTimes(2);
      expect(c.notesHaveManualOrder).toBe(true);
    });

    it('drag is a no-op when the position is unchanged', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([{ id: 'a', date_time: '2026-03-01' }] as Note[]),
      );
      const c = build();
      c.ngOnInit();
      c.dropNote({ previousIndex: 0, currentIndex: 0 } as never);
      expect(noteService.updateNote).not.toHaveBeenCalled();
    });

    it('places a new note at the top order in manual mode', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-01-01', order: 0 },
          { id: 'b', date_time: '2026-03-01', order: 5 },
        ] as Note[]),
      );
      const c = build();
      c.ngOnInit();
      c.addNote();
      // min order 0 → the new local note takes -1 (top of the manual order)
      expect(notes(c).at(0).get('order')!.value).toBe(-1);
      notes(c).at(0).get('message')!.setValue('m');
      noteService.createNote.mockReturnValue(of({ id: 'n-new' }));
      c.saveNoteAt(0);
      expect(noteService.createNote).toHaveBeenCalledWith(
        expect.objectContaining({ order: -1 }),
      );
      expect(notes(c).at(0).get('id')!.value).toBe('n-new');
    });

    it('re-sorts by date after saving a backdated note (manual order cleared)', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-08-02T00:00:00Z', order: 0, message: 'a' },
          { id: 'b', date_time: '2026-08-01T00:00:00Z', order: 1, message: 'b' },
        ] as Note[]),
      );
      noteService.updateNote.mockReturnValue(of({ id: 'a' } as Note));
      const c = build();
      c.ngOnInit();
      // Open the top note and backdate it to 7/28 — like the client's report.
      c.setNotesEditIndex(0);
      notes(c).at(0).get('date_time')!.setValue(new Date('2026-07-28T00:00:00Z'));
      c.saveNoteAt(0);
      // The list snaps back to newest-date-first: 8/1 above the 7/28 note.
      expect(ids(c)).toEqual(['b', 'a']);
      expect(c.notesHaveManualOrder).toBe(false);
    });

    it('keeps the current arrangement when a save leaves the date untouched', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-08-01T00:00:00Z', order: 0, message: 'a' },
          { id: 'b', date_time: '2026-08-02T00:00:00Z', order: 1, message: 'b' },
        ] as Note[]),
      );
      noteService.updateNote.mockReturnValue(of({ id: 'a' } as Note));
      const c = build();
      c.ngOnInit();
      c.setNotesEditIndex(0);
      notes(c).at(0).get('message')!.setValue('edited text only');
      c.saveNoteAt(0);
      // Message-only edit: the manual arrangement survives.
      expect(ids(c)).toEqual(['a', 'b']);
      expect(c.notesHaveManualOrder).toBe(true);
      // Only the edited note was persisted — no order-rewrite fan-out.
      expect(noteService.updateNote).toHaveBeenCalledTimes(1);
    });

    it('sortNotesByDate clears the order, persists null, and re-sorts by date', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-01-01', order: 0 },
          { id: 'b', date_time: '2026-03-01', order: 1 },
        ] as Note[]),
      );
      noteService.updateNote.mockReturnValue(of({} as Note));
      const c = build();
      c.ngOnInit();
      expect(ids(c)).toEqual(['a', 'b']); // manual order
      c.sortNotesByDate();
      expect(notes(c).controls.every(ct => ct.get('order')!.value === null)).toBe(true);
      expect(noteService.updateNote.mock.calls.every(call => call[0].order === null)).toBe(true);
      expect(ids(c)).toEqual(['b', 'a']); // now date-sorted
      expect(c.notesHaveManualOrder).toBe(false);
    });

    it('swallows a reorder persist error', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'a', date_time: '2026-03-01' },
          { id: 'b', date_time: '2026-01-01' },
        ] as Note[]),
      );
      noteService.updateNote.mockReturnValue(throwError(() => new Error('x')));
      const c = build();
      c.ngOnInit();
      expect(() => c.dropNote({ previousIndex: 1, currentIndex: 0 } as never)).not.toThrow();
    });
  });

  describe('students', () => {
    const seedStudent = (c: Contact) => {
      studentService.getStudentsByContact.mockReturnValue(
        of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT }]),
      );
      c.ngOnInit();
    };

    it('loads students into a plain array', () => {
      const c = build();
      seedStudent(c);
      expect(students(c)).toHaveLength(1);
      expect(students(c)[0].name).toBe('Pat');
    });

    it('availableMakeup returns the unexpired make-up balance', () => {
      const c = build();
      const s = {
        make_up_batches: [
          { minutes: 25, earned_date: new Date().toISOString() },
          { minutes: 10, earned_date: '2020-01-01T00:00:00Z' }, // expired
        ],
      } as Student;
      expect(c.availableMakeup(s)).toBe(25);
    });

    it('makeupSummary shows available · scheduled · left once the scheduled totals load', () => {
      const s = { id: 's-1', make_up_minutes: 270 } as Student;
      sessionsService.getScheduledMakeup.mockReturnValue(of(new Map([['s-1', 120]])));
      const c = build();
      seedStudent(c);
      expect(sessionsService.getScheduledMakeup).toHaveBeenCalledTimes(1);
      expect(c.scheduledMakeup(s)).toBe(120);
      expect(c.makeupSummary(s)).toBe('270 · 120 scheduled · 150 left');
      // A student with no pending make-ups: everything is left to schedule.
      expect(c.makeupSummary({ id: 's-2', make_up_minutes: 45 } as Student)).toBe('45 · 0 scheduled · 45 left');
      expect(c.makeupSummary({ make_up_minutes: 45 } as Student)).toBe('45 · 0 scheduled · 45 left');
    });

    it('makeupSummary is just the balance until (or unless) the scheduled read completes', () => {
      const c = build();
      expect(c.scheduledMakeup({ id: 's-1' } as Student)).toBeNull();
      expect(c.makeupSummary({ id: 's-1', make_up_minutes: 270 } as Student)).toBe('270');
      // A failed read leaves it that way rather than showing false zeros.
      sessionsService.getScheduledMakeup.mockReturnValue(throwError(() => new Error('boom')));
      seedStudent(c);
      expect(c.makeupSummary({ id: 's-1', make_up_minutes: 270 } as Student)).toBe('270');
    });

    it('a tutor sees scheduled and left on their own roster too', () => {
      isAdmin = false;
      sessionsService.getScheduledMakeup.mockReturnValue(of(new Map([['s-1', 30]])));
      const c = build();
      c.ngOnInit();
      expect(sessionsService.getScheduledMakeup).toHaveBeenCalledTimes(1);
      // The tutor never reads other tutors' sessions for it.
      expect(sessionsService.getAllSessions).not.toHaveBeenCalled();
      expect(c.makeupSummary({ id: 's-1', make_up_minutes: 90 } as Student)).toBe('90 · 30 scheduled · 60 left');
    });

    it.each([true, false])('re-reads the scheduled tallies after the sessions dialog closes (admin: %s)', admin => {
      isAdmin = admin;
      const c = build();
      c.ngOnInit();
      sessionsService.getScheduledMakeup.mockClear();
      c.openSessionsDialog({ id: 's-1' } as Student);
      expect(sessionsService.getScheduledMakeup).toHaveBeenCalledTimes(1);
    });

    it('qualifiesForSiblingDiscount is true with 3+ active packaged students', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([
          { id: 's-1', status: StudentStatus.ACTIVE_STUDENT, package: 'Succeed' },
          { id: 's-2', status: StudentStatus.ACTIVE_STUDENT, package: 'Thrive' },
          { id: 's-3', status: StudentStatus.ACTIVE_STUDENT, package: 'Thrive' },
        ]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.qualifiesForSiblingDiscount).toBe(true);
    });

    it('qualifiesForSiblingDiscount is false for a two-student family', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([
          { id: 's-1', status: StudentStatus.ACTIVE_STUDENT, package: 'Succeed' },
          { id: 's-2', status: StudentStatus.ACTIVE_STUDENT, package: 'Thrive' },
        ]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.qualifiesForSiblingDiscount).toBe(false);
    });

    it('qualifiesForSiblingDiscount ignores onboarding and package-less students', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([
          { id: 's-1', status: StudentStatus.ACTIVE_STUDENT, package: 'Succeed' },
          { id: 's-2', status: StudentStatus.ONBOARDING, package: 'Thrive' },
          { id: 's-3', status: StudentStatus.ACTIVE_STUDENT }, // no package
          { id: 's-4', status: StudentStatus.ACTIVE_STUDENT, package: 'Thrive' },
        ]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.qualifiesForSiblingDiscount).toBe(false);
    });

    it('hasScholarshipStudent is true when any student holds a scholarship', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([
          { id: 's-1', status: StudentStatus.ACTIVE_STUDENT },
          { id: 's-2', status: StudentStatus.ACTIVE_STUDENT, scholarship: true },
        ]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.hasScholarshipStudent).toBe(true);
    });

    it('hasScholarshipStudent is false without any scholarship students', () => {
      const c = build();
      c.ngOnInit();
      expect(c.hasScholarshipStudent).toBe(false);
    });

    it('maps a legacy twenty_five_received=true to Received in the tri-state', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ twenty_five_received: true, twenty_five_status: undefined })]),
      );
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['twenty_five_status'].value).toBe('Received');
    });

    it('prefers a stored twenty_five_status over the legacy checkbox', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ twenty_five_received: true, twenty_five_status: 'N/A' })]),
      );
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['twenty_five_status'].value).toBe('N/A');
    });

    it('defaults the tri-state to Pending for an untouched contact', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ twenty_five_received: undefined, twenty_five_status: undefined })]),
      );
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['twenty_five_status'].value).toBe('Pending');
    });

    it('defaults the sibling discount to 0 when the contact has none', () => {
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['sibling_discount'].value).toBe(0);
    });

    it('loads an existing sibling discount into the form', () => {
      contactService.getContact.mockReturnValue(of([fullContact({ sibling_discount: 15 })]));
      const c = build();
      c.ngOnInit();
      expect(form(c).controls['sibling_discount'].value).toBe(15);
    });

    it('opens the Student dialog in create mode with the contact id and tutors', () => {
      afterClosed = false;
      const c = build();
      c.ngOnInit();
      c.openStudentDialog('create');
      expect(dialog.open).toHaveBeenCalled();
      const config = dialog.open.mock.calls.at(-1)![1] as { data: Record<string, unknown> };
      expect(config.data['mode']).toBe('create');
      expect(config.data['contactId']).toBe('c-1');
      expect(config.data['student']).toBeUndefined();
    });

    it('passes the student through in edit mode', () => {
      afterClosed = false;
      const c = build();
      seedStudent(c);
      c.openStudentDialog('edit', students(c)[0]);
      const config = dialog.open.mock.calls.at(-1)![1] as { data: Record<string, unknown> };
      expect(config.data['mode']).toBe('edit');
      expect((config.data['student'] as Student).id).toBe('s-1');
    });

    it('reloads students when the dialog reports a change', () => {
      afterClosed = true;
      const c = build();
      seedStudent(c); // getStudentsByContact called once on init
      c.openStudentDialog('delete', students(c)[0]);
      // A truthy close triggers a reload — a second fetch.
      expect(studentService.getStudentsByContact).toHaveBeenCalledTimes(2);
    });

    it('does not reload when the dialog is dismissed', () => {
      afterClosed = false;
      const c = build();
      seedStudent(c);
      c.openStudentDialog('edit', students(c)[0]);
      expect(studentService.getStudentsByContact).toHaveBeenCalledTimes(1);
    });

    it('swallows a students reload error', () => {
      afterClosed = true;
      const c = build();
      seedStudent(c);
      studentService.getStudentsByContact.mockReturnValue(throwError(() => new Error('x')));
      expect(() => c.openStudentDialog('delete', { id: 's-1' } as Student)).not.toThrow();
    });

    it('never rewrites billing records after a student change (the Billing page reads the service)', () => {
      afterClosed = true;
      const before = { id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT, btc_and_me: false } as Student;
      studentService.getStudentsByContact.mockReturnValue(
        of([{ ...before, btc_and_me: true }]),
      );
      const c = build();
      c.ngOnInit();
      c.openStudentDialog('edit', before);
      c.openStudentDialog('delete', before);
      expect(billingService.getBillingRecordsByContact).not.toHaveBeenCalled();
      expect(billingService.upsertBillingRecord).not.toHaveBeenCalled();
    });

    it('opens the pending-schedule dialog for THAT change after a scheduled package change', () => {
      afterClosed = { openPendingScheduleFor: { studentId: 's-1', effective: '2027-01-01' } };
      studentService.getStudentsByContact.mockReturnValue(
        of([{
          id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT, assigned_tutor_id: 't-1',
          pending_changes: [{ package: 'Achieve', effective: '2026-09-01' }, { package: 'Excel', effective: '2027-01-01' }],
        }]),
      );
      contactService.getContact.mockReturnValue(of([{ id: 't-1', first_name: 'Tess' }]));
      billingService.getBillingRecordsByContact.mockReturnValue(of([]));
      const c = build();
      c.ngOnInit();
      c.openStudentDialog('edit', { id: 's-1' } as Student);
      const scheduleCall = dialog.open.mock.calls.find(call => call[0] === ManageScheduleDialog);
      expect(scheduleCall).toBeDefined();
      expect((scheduleCall![1] as { data: { pendingEffective?: string } }).data.pendingEffective).toBe('2027-01-01');
    });

    it('lists each scheduled change on the student card and opens the pending-schedule dialog per change', () => {
      contactService.getContact.mockReturnValue(of([{ id: 't-1', first_name: 'Tess' }]));
      const c = build();
      const student = {
        id: 's-1', assigned_tutor_id: 't-1',
        pending_changes: [
          { package: 'Excel', effective: '2027-01-01', schedule: [{ weekday: 'MONDAY', start_time: '10:00', end_time: '10:30' }] },
          { package: 'Achieve', effective: '2026-09-01' },
        ],
      } as Student;
      const changes = c.pendingChanges(student);
      expect(changes.map(ch => c.pendingChangeNote(ch))).toEqual(['→ Achieve from Sep 1', '→ Excel from Jan 1']);
      expect(c.pendingChanges({} as Student)).toEqual([]);
      // Legacy single change still renders.
      expect(c.pendingChanges({ pending_package: 'Achieve', pending_package_effective: '2026-09-01' } as Student))
        .toHaveLength(1);
      c.openManageScheduleDialog(student, '2027-01-01');
      const scheduleCall = dialog.open.mock.calls.find(call => call[0] === ManageScheduleDialog);
      expect((scheduleCall![1] as { data: { pendingEffective?: string } }).data.pendingEffective).toBe('2027-01-01');
    });

    it('opens Manage Schedule after a corrected current package', () => {
      afterClosed = { openScheduleForStudentId: 's-1' };
      studentService.getStudentsByContact.mockReturnValue(
        of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT, assigned_tutor_id: 't-1' }]),
      );
      contactService.getContact.mockReturnValue(of([{ id: 't-1', first_name: 'Tess' }]));
      const c = build();
      c.ngOnInit();
      c.openStudentDialog('edit', { id: 's-1' } as Student);
      // First open is the Student dialog; the correction result opens Manage Schedule.
      const opened = dialog.open.mock.calls.map(call => call[0]);
      expect(opened).toContain(ManageScheduleDialog);
    });
  });


  describe('cancel, discard, auto-renew', () => {
    const seedStudent = (c: Contact) => {
      studentService.getStudentsByContact.mockReturnValue(
        of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT,
              schedule: [{ weekday: 'MONDAY', start_time: '10:00', end_time: '11:00' }] }]),
      );
      c.ngOnInit();
    };

    it('cancels a note edit, reverting changes', () => {
      const c = build();
      noteService.getNotesByRecipient.mockReturnValue(of([{ id: 'n-1', message: 'hi' } as Note]));
      c.ngOnInit();
      c.setNotesEditIndex(0);
      notes(c).at(0).get('message')?.setValue('changed');
      c.cancelNoteEdit(0);
      expect(notes(c).at(0).get('message')?.value).toBe('hi');
      expect((c as unknown as { notesEditIndex: number }).notesEditIndex).toBe(-1);
    });

    it('cancels a newly added note by discarding it locally', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      c.cancelNoteEdit(0);
      // Never persisted, so nothing to delete server-side.
      expect(noteService.deleteNote).not.toHaveBeenCalled();
      expect(notes(c).length).toBe(0);
    });

    it('discards contact form changes back to the loaded record', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['first_name'].setValue('Zzz');
      form(c).markAsDirty();
      c.discardContactChanges();
      expect(form(c).controls['first_name'].value).toBe('Ada');
      expect(form(c).pristine).toBe(true);
    });

    it('shows the package start on the card, read as a local day', () => {
      const c = build();
      studentService.getStudentsByContact.mockReturnValue(
        of([
          { id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT,
            package: 'Achieve', package_start_date: '2026-07-01T04:00:00.000Z' },
          { id: 's-2', contact_id: 'c-1', name: 'Sam', status: StudentStatus.ACTIVE_STUDENT,
            package: 'Achieve', package_start_date: '2026-10-10T00:00:00' },
          { id: 's-3', contact_id: 'c-1', name: 'Kim', status: StudentStatus.ACTIVE_STUDENT },
        ]),
      );
      c.ngOnInit();
      const [pat, sam, kim] = students(c);
      expect(c.packageStartLabel(pat)).toBe('Jul 1, 2026');
      expect(c.packageStartLabel(sam)).toBe('Oct 10, 2026');
      expect(c.packageStartLabel(kim)).toBeNull();
      expect(c.packageStartLabel({ package_start_date: 'soon' } as Student)).toBeNull();
      const fixture = TestBed.createComponent(Contact);
      fixture.componentInstance.id = 'c-1';
      fixture.detectChanges();
      const text = (fixture.nativeElement as HTMLElement).textContent ?? '';
      expect(text).toContain('Started: Jul 1, 2026');
      expect(text).toContain('Started: Oct 10, 2026');
      expect((text.match(/Started:/g) ?? []).length).toBe(2);
    });

    describe('package start before the first lesson', () => {
      const charlotte = {
        id: 's-ch', contact_id: 'c-1', name: 'Charlotte', status: StudentStatus.ACTIVE_STUDENT,
        package: 'Succeed', package_start_date: '2026-10-21T04:00:00.000Z',
        schedule: [
          { weekday: 'TUESDAY', start_time: '13:30', end_time: '14:00' },
          { weekday: 'THURSDAY', start_time: '13:30', end_time: '14:00' },
        ],
      };
      const lessons = [
        { student_id: 's-ch', type: SessionType.TRIAL, start_datetime: '2026-10-15T17:00:00' },
        { student_id: 's-ch', type: SessionType.TUTORING, start_datetime: '2026-10-27T17:30:00' },
        { student_id: 's-ch', type: SessionType.TUTORING, start_datetime: '2026-10-29T17:30:00' },
      ];

      it('reads each scheduled student\'s first lesson and warns on the card about the phantom slot', () => {
        studentService.getStudentsByContact.mockReturnValue(of([charlotte]));
        sessionsService.getSessionsByStudent.mockReturnValue(of(lessons));
        const c = build();
        c.ngOnInit();
        expect(sessionsService.getSessionsByStudent).toHaveBeenCalledWith('s-ch');
        expect(c.startGap(students(c)[0])).toBe(
          'Billing starts Oct 21 but the first lesson is Oct 27: 1 scheduled slot will be billed with no session. Move the start date to Oct 27.',
        );
        // The dialog gets the first lesson so it can warn live.
        c.openStudentDialog('edit', students(c)[0]);
        expect(dialog.open).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ data: expect.objectContaining({ firstLessonKey: '2026-10-27' }) }),
        );
      });

      it("hands the family's billing cycle to the student dialog", () => {
        studentService.getStudentsByContact.mockReturnValue(of([charlotte]));
        sessionsService.getSessionsByStudent.mockReturnValue(of(lessons));
        const c = build();
        c.ngOnInit();
        (c as unknown as { contactForm: FormGroup }).contactForm.controls['billing_cycle'].setValue('monthly');
        c.openStudentDialog('edit', students(c)[0]);
        expect(dialog.open).toHaveBeenCalledWith(
          expect.anything(),
          expect.objectContaining({ data: expect.objectContaining({ billingCycle: 'monthly' }) }),
        );
      });

      it('is quiet when the start is the first lesson, when the read fails, or for an unscheduled student', () => {
        studentService.getStudentsByContact.mockReturnValue(of([
          { ...charlotte, package_start_date: '2026-10-27T04:00:00.000Z' },
          { ...charlotte, id: 's-none', schedule: [] },
        ]));
        sessionsService.getSessionsByStudent.mockReturnValue(of(lessons.map(l => ({ ...l, student_id: 's-ch' }))));
        const c = build();
        c.ngOnInit();
        expect(sessionsService.getSessionsByStudent).toHaveBeenCalledTimes(1);
        expect(c.startGap(students(c)[0])).toBeNull();
        expect(c.startGap(students(c)[1])).toBeNull();
      });

      it('leaves the warning off when the sessions read fails', () => {
        sessionsService.getSessionsByStudent.mockReturnValue(throwError(() => new Error('x')));
        studentService.getStudentsByContact.mockReturnValue(of([charlotte]));
        const c = build();
        c.ngOnInit();
        expect(c.startGap(students(c)[0])).toBeNull();
      });
    });

    it('warns on the card when the schedule has fewer slots than the package', () => {
      const c = build();
      studentService.getStudentsByContact.mockReturnValue(
        of([{
          id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT,
          package: 'Achieve', schedule: [{ weekday: 'TUESDAY', start_time: '14:30', end_time: '15:00' }],
        }]),
      );
      scheduleService.resolveDef.mockReturnValue({ monthlyCost: 546, sessionsPerWeek: 3, sessionLengthMin: 30 });
      c.ngOnInit();
      expect(c.scheduleGap(students(c)[0]))
        .toBe('Schedule has 1 of 3 sessions per week. Use Manage schedule to fix it.');
      const fixture = TestBed.createComponent(Contact);
      fixture.componentInstance.id = 'c-1';
      fixture.detectChanges();
      expect((fixture.nativeElement as HTMLElement).querySelector('.schedule-gap')?.textContent)
        .toContain('Schedule has 1 of 3 sessions per week');
    });

    it('shows no schedule warning when the slots match, cannot be compared, or there is no schedule', () => {
      const c = build();
      studentService.getStudentsByContact.mockReturnValue(
        of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT, package: 'Thrive' }]),
      );
      scheduleService.resolveDef.mockReturnValue({ monthlyCost: 1, sessionsPerWeek: 1, sessionLengthMin: 30 });
      c.ngOnInit();
      const student = students(c)[0];
      expect(c.scheduleGap(student)).toBeNull(); // no schedule
      student.schedule = [{ weekday: 'MONDAY', start_time: '10:00', end_time: '10:30' }];
      expect(c.scheduleGap(student)).toBeNull(); // matches
      scheduleService.resolveDef.mockReturnValue(null);
      expect(c.scheduleGap(student)).toBeNull(); // unresolvable package
      (c as unknown as { catalog: unknown }).catalog = null;
      expect(c.scheduleGap(student)).toBeNull(); // catalog not loaded
    });

    it('summarizes a student schedule for the card', () => {
      const c = build();
      seedStudent(c);
      scheduleService.scheduleSummary.mockReturnValue(['Mon 10:00 AM', 'Wed 10:00 AM']);
      expect(c.scheduleSummary(students(c)[0])).toBe('Mon 10:00 AM · Wed 10:00 AM');
    });

    it('canManageSchedule requires both an assigned tutor and a package', () => {
      const c = build();
      expect(c.canManageSchedule({} as Student)).toBe(false);
      expect(c.canManageSchedule({ assigned_tutor_id: 't-1' } as Student)).toBe(false);
      expect(c.canManageSchedule({ package: 'Determination' } as Student)).toBe(false);
      expect(
        c.canManageSchedule({ assigned_tutor_id: 't-1', package: 'Determination' } as Student),
      ).toBe(true);
    });

    it('opens the Manage Schedule dialog and reloads on a persisted change', () => {
      afterClosed = { id: 's-1', schedule: [] } as unknown as Student;
      const c = build();
      seedStudent(c); // one fetch on init
      contactService.getContact.mockReturnValue(of([{ id: 't-1', first_name: 'Tess' }]));
      c.openManageScheduleDialog({ id: 's-1', assigned_tutor_id: 't-1' } as Student);
      expect(dialog.open).toHaveBeenCalled();
      expect(studentService.getStudentsByContact).toHaveBeenCalledTimes(2);
    });

    it('opens the schedule dialog even when the tutor fetch fails', () => {
      afterClosed = undefined;
      const c = build();
      seedStudent(c);
      contactService.getContact.mockReturnValue(throwError(() => new Error('x')));
      c.openManageScheduleDialog({ id: 's-1', assigned_tutor_id: 't-1' } as Student);
      expect(dialog.open).toHaveBeenCalled();
    });

    it('does not reload when the Manage Schedule dialog is cancelled', () => {
      afterClosed = undefined;
      const c = build();
      seedStudent(c);
      contactService.getContact.mockReturnValue(of([{ id: 't-1', first_name: 'Tess' }]));
      c.openManageScheduleDialog({ id: 's-1', assigned_tutor_id: 't-1' } as Student);
      expect(studentService.getStudentsByContact).toHaveBeenCalledTimes(1);
    });

    it('discard with no loaded contact only resets the form state', () => {
      const c = build(); // no ngOnInit → loadedContact undefined
      expect(() => c.discardContactChanges()).not.toThrow();
      expect(form(c).pristine).toBe(true);
    });
  });

  describe('account management', () => {
    it('creates an account and mirrors it onto the contact record', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('Tutors');
      contactService.adminCreateUser.mockReturnValue(of({ message: 'ok' }));
      c.createAccount();
      expect(contactService.adminCreateUser).toHaveBeenCalledWith(
        'ada@example.com', 'Tutors', 'c-1',
      );
      expect((c as unknown as { accountCreated: boolean }).accountCreated).toBe(true);
      expect(form(c).controls['user_profile_created'].value).toBe(true);
      // The mirror is persisted so the table matches Cognito without a manual save.
      expect(contactService.updateContact).toHaveBeenCalledWith(
        expect.objectContaining({ user_profile_created: true, user_group: 'Tutors' }),
      );
    });

    it('flags an error when the group is missing', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('');
      c.createAccount();
      expect(contactService.adminCreateUser).not.toHaveBeenCalled();
      expect((c as unknown as { accountError: boolean }).accountError).toBe(true);
    });

    it('needs an email for a login account even though the contact does not', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('Tutors');
      form(c).controls['email'].setValue('   ');
      expect(form(c).controls['email'].valid).toBe(true); // the contact itself is fine
      expect(c.hasEmail).toBe(false);
      c.createAccount();
      expect(contactService.adminCreateUser).not.toHaveBeenCalled();
      expect((c as unknown as { accountError: boolean }).accountError).toBe(true);
      form(c).controls['email'].setValue('ada@example.com');
      expect(c.hasEmail).toBe(true);
    });

    it('flags an error when account creation fails', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('Tutors');
      contactService.adminCreateUser.mockReturnValue(throwError(() => new Error('x')));
      c.createAccount();
      expect((c as unknown as { accountError: boolean }).accountError).toBe(true);
      expect((c as unknown as { accountLoading: boolean }).accountLoading).toBe(false);
    });

    it('deletes an account and mirrors it onto the contact record', () => {
      const c = build();
      c.ngOnInit();
      contactService.adminDeleteUser.mockReturnValue(of({ message: 'ok' }));
      c.deleteAccount();
      expect(contactService.adminDeleteUser).toHaveBeenCalled();
      expect((c as unknown as { accountCreated: boolean }).accountCreated).toBe(false);
      expect(form(c).controls['user_profile_created'].value).toBe(false);
      expect(contactService.updateContact).toHaveBeenCalledWith(
        expect.objectContaining({ user_profile_created: false }),
      );
    });

    it('handles a delete-account error', () => {
      const c = build();
      c.ngOnInit();
      contactService.adminDeleteUser.mockReturnValue(throwError(() => new Error('x')));
      c.deleteAccount();
      expect((c as unknown as { accountLoading: boolean }).accountLoading).toBe(false);
    });

    it('clears the loading flag when mirroring the account onto the contact fails', () => {
      const c = build();
      c.ngOnInit();
      contactService.adminDeleteUser.mockReturnValue(of({ message: 'ok' }));
      contactService.updateContact.mockReturnValue(throwError(() => new Error('x')));
      c.deleteAccount();
      expect((c as unknown as { accountLoading: boolean }).accountLoading).toBe(false);
    });
  });

  describe('schedule trial button', () => {
    it('is enabled whenever a tutor is available to run the trial', () => {
      contactService.getStaff.mockReturnValue(
        of([{ id: 't-1', first_name: 'Tess', status: 'Staff', currently_accepting_students: true, service: Service.HIRING }]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.canScheduleTrial({ id: 's-1', assigned_tutor_id: 't-1' } as Student)).toBe(true);
      // No assigned tutor (or an unknown one) is fine — any current tutor can be picked.
      expect(c.canScheduleTrial({ id: 's-2' } as Student)).toBe(true);
      expect(c.canScheduleTrial({ id: 's-3', assigned_tutor_id: 't-unknown' } as Student)).toBe(true);
      // An unsaved student has nothing to attach a session to.
      expect(c.canScheduleTrial({ assigned_tutor_id: 't-1' } as Student)).toBe(false);
    });

    it('is disabled when no tutor exists at all', () => {
      contactService.getStaff.mockReturnValue(of([]));
      const c = build();
      c.ngOnInit();
      expect(c.canScheduleTrial({ id: 's-1' } as Student)).toBe(false);
    });

    it('offers current tutors only (not admin-only staff, former staff or applicants), sorted by name', () => {
      contactService.getStaff.mockReturnValue(of([
        { id: 't-2', first_name: 'Zed', status: 'Staff', service: Service.HIRING, currently_accepting_students: false },
        { id: 't-1', first_name: 'Amy', status: 'Staff', service: Service.HIRING, currently_accepting_students: true },
        { id: 'a-1', first_name: 'Office', status: 'Staff', service: Service.HIRING, is_tutor: false },
        { id: 'f-1', first_name: 'Former', status: 'Former Staff', service: Service.HIRING },
        { id: 'e-1', first_name: 'Applicant', status: 'Inquiry submitted', service: Service.EMPLOYMENT_INQUIRY },
      ]));
      const c = build();
      c.ngOnInit();
      // A tutor at capacity (not accepting) can still run a trial.
      expect(c.trialTutors.map(t => t.id)).toEqual(['t-1', 't-2']);
    });

    it('passes the assigned tutor as the default plus every trial tutor', () => {
      contactService.getStaff.mockReturnValue(of([
        { id: 't-1', first_name: 'Tess', status: 'Staff', service: Service.HIRING },
        { id: 't-2', first_name: 'Christian', status: 'Staff', service: Service.HIRING },
      ]));
      const c = build();
      c.ngOnInit();
      dialog.open.mockClear();
      const student = { id: 's-1', contact_id: 'c-1', assigned_tutor_id: 't-1' } as Student;
      c.openTrialDialog(student);
      const config = (dialog.open.mock.calls[0] as unknown[])[1] as {
        data: { student: Student; tutor?: { id: string }; tutors: { id: string }[] };
      };
      expect(config.data.student).toBe(student);
      expect(config.data.tutor?.id).toBe('t-1');
      expect(config.data.tutors.map(t => t.id)).toEqual(['t-2', 't-1']);
    });

    it('keeps the trial date when the dialog reports a trial without a date sync', () => {
      contactService.getStaff.mockReturnValue(
        of([{ id: 't-1', first_name: 'Tess', status: 'Staff', service: Service.HIRING }]),
      );
      afterClosed = true;
      const c = build();
      c.ngOnInit();
      const student = { id: 's-1', contact_id: 'c-1', assigned_tutor_id: 't-1', trial_date: '2026-01-10' } as Student;
      c.openTrialDialog(student);
      expect(student.trial_date).toBe('2026-01-10');
    });

    it('opens the trial dialog and syncs the returned date onto the student', () => {
      contactService.getStaff.mockReturnValue(
        of([{ id: 't-1', first_name: 'Tess', status: 'Staff', currently_accepting_students: true, service: Service.HIRING }]),
      );
      afterClosed = '2026-08-21';
      const c = build();
      c.ngOnInit();
      const student = { id: 's-1', contact_id: 'c-1', assigned_tutor_id: 't-1' } as Student;
      c.openTrialDialog(student);
      expect(dialog.open).toHaveBeenCalled();
      expect(student.trial_date).toBe('2026-08-21');
    });

    it('does nothing when no tutor can run a trial', () => {
      contactService.getStaff.mockReturnValue(of([]));
      const c = build();
      c.ngOnInit();
      dialog.open.mockClear();
      c.openTrialDialog({ id: 's-1' } as Student);
      expect(dialog.open).not.toHaveBeenCalled();
    });
  });

  describe('per-student trial dates', () => {
    const trialStudent = () => ({
      id: 's-1', contact_id: 'c-1', name: 'Pat',
      status: StudentStatus.ONBOARDING, trial_date: '2026-08-10',
    });

    it('parses the stored date for the picker without a UTC off-by-one', () => {
      const c = build();
      const date = c.trialDateFor(trialStudent() as Student)!;
      expect(date.getFullYear()).toBe(2026);
      expect(date.getMonth()).toBe(7);
      expect(date.getDate()).toBe(10);
      expect(c.trialDateFor({ id: 's-2' } as Student)).toBeNull();
    });

    it('saves a picked date as a partial student update', () => {
      studentService.updateStudent.mockReturnValue(of({}));
      const c = build();
      const student = trialStudent() as Student;
      c.saveTrialDate(student, new Date(2026, 7, 21));
      expect(studentService.updateStudent).toHaveBeenCalledWith({
        id: 's-1', contact_id: 'c-1', name: 'Pat', trial_date: '2026-08-21',
      });
      expect(student.trial_date).toBe('2026-08-21');
    });

    it('skips saves for unchanged dates, null dates, and id-less students', () => {
      const c = build();
      c.saveTrialDate(trialStudent() as Student, new Date(2026, 7, 10));
      c.saveTrialDate(trialStudent() as Student, null);
      c.saveTrialDate({ contact_id: 'c-1' } as Student, new Date(2026, 7, 21));
      expect(studentService.updateStudent).not.toHaveBeenCalled();
    });

    it('clears the in-flight guard when the save fails', () => {
      studentService.updateStudent.mockReturnValue(throwError(() => new Error('x')));
      const c = build();
      const student = trialStudent() as Student;
      c.saveTrialDate(student, new Date(2026, 7, 21));
      expect(student.trial_date).toBe('2026-08-10');
      // A retry after the failure fires a fresh request.
      studentService.updateStudent.mockReturnValue(of({}));
      c.saveTrialDate(student, new Date(2026, 7, 22));
      expect(student.trial_date).toBe('2026-08-22');
    });
  });

  describe('mailing address (admin-only)', () => {
    const address = {
      address_line1: '1 Main St', address_line2: 'Apt 2', city: 'Scranton', state: 'PA', zip: '18503',
    };

    it('loads the stored address into the form', () => {
      contactService.getContact.mockReturnValue(of([fullContact(address)]));
      const c = build();
      c.ngOnInit();
      for (const [key, value] of Object.entries(address)) {
        expect(form(c).controls[key].value).toBe(value);
      }
    });

    it('reads a contact without an address as blanks', () => {
      const c = build();
      c.ngOnInit();
      for (const key of Object.keys(address)) {
        expect(form(c).controls[key].value).toBe('');
      }
    });

    it('saves the address with the contact', () => {
      const c = build();
      c.ngOnInit();
      for (const [key, value] of Object.entries(address)) {
        form(c).controls[key].setValue(value);
      }
      contactService.updateContact.mockReturnValue(of({} as ContactModel));
      c.updateContact();
      expect(contactService.updateContact).toHaveBeenCalledWith(expect.objectContaining(address));
    });

    it('accepts ZIP and ZIP+4, rejects anything else, and allows a blank', () => {
      const c = build();
      c.ngOnInit();
      const zip = form(c).controls['zip'];
      zip.setValue('18503');
      expect(zip.valid).toBe(true);
      zip.setValue('18503-1234');
      expect(zip.valid).toBe(true);
      zip.setValue('1850');
      expect(zip.hasError('pattern')).toBe(true);
      zip.setValue('');
      expect(zip.valid).toBe(true);
    });

    it('is disabled for non-admins, so it never travels in their payload', () => {
      isAdmin = false;
      contactService.getContact.mockReturnValue(of([fullContact(address)]));
      const c = build();
      c.ngOnInit();
      for (const key of Object.keys(address)) {
        expect(form(c).controls[key].disabled).toBe(true);
        expect(key in form(c).value).toBe(false);
      }
    });

    it('offers the US state codes', () => {
      const c = build();
      expect((c as unknown as { usStates: string[] }).usStates).toContain('PA');
    });
  });

  describe('updateContact', () => {
    beforeEach(() => jest.useFakeTimers());
    afterEach(() => jest.useRealTimers());

    it('saves a valid form and flashes a success flag', () => {
      const c = build();
      c.ngOnInit();
      contactService.updateContact.mockReturnValue(of({} as ContactModel));
      c.updateContact();
      expect(contactService.updateContact).toHaveBeenCalled();
      expect((c as unknown as { updatedSuccessfully: boolean }).updatedSuccessfully).toBe(true);
      jest.advanceTimersByTime(1000);
      expect((c as unknown as { updatedSuccessfully: boolean }).updatedSuccessfully).toBe(false);
    });

    it('saves a contact with a blank email as no email at all', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['email'].setValue('  ');
      contactService.updateContact.mockReturnValue(of({} as ContactModel));
      c.updateContact();
      expect(contactService.updateContact).toHaveBeenCalledTimes(1);
      const sent = contactService.updateContact.mock.calls[0][0] as { email?: string };
      expect(sent.email).toBeUndefined();
      expect((c as unknown as { updateInvalid: boolean }).updateInvalid).toBe(false);
    });

    it('surfaces an invalid form instead of silently bailing', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['phone_number'].setValue('570-236-001'); // 9 digits
      c.updateContact();
      expect(contactService.updateContact).not.toHaveBeenCalled();
      expect((c as unknown as { updateInvalid: boolean }).updateInvalid).toBe(true);
      // Field errors render because everything is marked touched.
      expect(form(c).controls['phone_number'].touched).toBe(true);
      // Fixing the field and saving clears the flag.
      form(c).controls['phone_number'].setValue('5702360011');
      contactService.updateContact.mockReturnValue(of({} as ContactModel));
      c.updateContact();
      expect((c as unknown as { updateInvalid: boolean }).updateInvalid).toBe(false);
      expect(contactService.updateContact).toHaveBeenCalled();
    });

    it('discard clears the invalid-save banner', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['phone_number'].setValue('123');
      c.updateContact();
      expect((c as unknown as { updateInvalid: boolean }).updateInvalid).toBe(true);
      c.discardContactChanges();
      expect((c as unknown as { updateInvalid: boolean }).updateInvalid).toBe(false);
    });

    it('flashes an error flag on failure', () => {
      const c = build();
      c.ngOnInit();
      contactService.updateContact.mockReturnValue(throwError(() => new Error('x')));
      c.updateContact();
      expect((c as unknown as { updateError: boolean }).updateError).toBe(true);
      jest.advanceTimersByTime(1000);
      expect((c as unknown as { updateError: boolean }).updateError).toBe(false);
    });

    it('includes the selected hire type in the save payload', () => {
      const c = build();
      c.ngOnInit();
      form(c).controls['hire_type'].setValue('W2');
      contactService.updateContact.mockReturnValue(of({} as ContactModel));
      c.updateContact();
      expect(contactService.updateContact).toHaveBeenCalledWith(
        expect.objectContaining({ hire_type: 'W2' }),
      );
    });

    it('offers exactly the two hire classifications', () => {
      const c = build();
      expect((c as unknown as { hireTypeOptions: string[] }).hireTypeOptions).toEqual(['W2', '1099']);
    });

    describe('parent-status cascade', () => {
      const family = (status: string) =>
        contactService.getContact.mockReturnValue(
          of([fullContact({ service: Service.TUTORING, status })]),
        );

      beforeEach(() => {
        contactService.updateContact.mockReturnValue(of({} as ContactModel));
        studentService.updateStudent.mockReturnValue(of({}));
      });

      it('cascades a deactivating change onto every student not already there', () => {
        family('Active Client');
        studentService.getStudentsByContact.mockReturnValue(
          of([
            { id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT },
            { id: 's-2', contact_id: 'c-1', name: 'Sam', status: StudentStatus.MIA },
          ]),
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('MIA');
        c.updateContact();

        // Only the non-MIA student is updated, with the partial payload shape.
        expect(studentService.updateStudent).toHaveBeenCalledTimes(1);
        const d = new Date();
        const today = `${d.getFullYear()}-${`${d.getMonth() + 1}`.padStart(2, '0')}-${`${d.getDate()}`.padStart(2, '0')}`;
        expect(studentService.updateStudent).toHaveBeenCalledWith({
          id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.MIA,
          service_end_date: today, end_status: StudentStatus.MIA,
        });
        // The cascaded student's upcoming pending tutoring sessions are dropped.
        expect(scheduleService.deleteFuturePendingSessions).toHaveBeenCalledTimes(1);
        expect(scheduleService.deleteFuturePendingSessions).toHaveBeenCalledWith('s-1');
        // Students are re-fetched afterwards (initial load + post-cascade).
        expect(studentService.getStudentsByContact).toHaveBeenCalledTimes(2);
      });

      it('a student ended by the cascade loses their last day for make-ups', () => {
        family('Active Client');
        studentService.getStudentsByContact.mockReturnValue(
          of([{
            id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT,
            service_end_date: '2026-01-31', makeup_end_date: '2999-01-31',
          }]),
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('MIA');
        c.updateContact();
        expect(studentService.updateStudent).toHaveBeenCalledWith({
          id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.MIA,
          service_end_date: '2026-01-31', end_status: StudentStatus.MIA, makeup_end_date: null,
        });
      });

      it('a student who was not in service gets no end date', () => {
        family('Active Client');
        studentService.getStudentsByContact.mockReturnValue(
          of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ONBOARDING }]),
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('MIA');
        c.updateContact();
        expect(studentService.updateStudent).toHaveBeenCalledWith({
          id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.MIA,
        });
      });

      it('still reloads the students when a session cleanup fails', () => {
        family('Active Client');
        studentService.getStudentsByContact.mockReturnValue(
          of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT }]),
        );
        scheduleService.deleteFuturePendingSessions.mockReturnValueOnce(
          throwError(() => new Error('x')) as never,
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('MIA');
        c.updateContact();
        expect(studentService.updateStudent).toHaveBeenCalledTimes(1);
        expect(studentService.getStudentsByContact).toHaveBeenCalledTimes(2);
      });

      it('maps Former Client to Past Student', () => {
        family('Active Client');
        studentService.getStudentsByContact.mockReturnValue(
          of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT }]),
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('Former Client');
        c.updateContact();
        expect(studentService.updateStudent).toHaveBeenCalledWith(
          expect.objectContaining({ status: StudentStatus.PAST_STUDENT }),
        );
      });

      it('does not cascade when the status is unchanged', () => {
        family('MIA');
        studentService.getStudentsByContact.mockReturnValue(
          of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT }]),
        );
        const c = build();
        c.ngOnInit();
        c.updateContact();
        expect(studentService.updateStudent).not.toHaveBeenCalled();
      });

      it('does not cascade a return to Active Client', () => {
        family('MIA');
        studentService.getStudentsByContact.mockReturnValue(
          of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.MIA }]),
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('Active Client');
        c.updateContact();
        expect(studentService.updateStudent).not.toHaveBeenCalled();
      });

      it('never cascades for a hiring (staff) contact', () => {
        contactService.getContact.mockReturnValue(
          of([fullContact({ service: Service.HIRING, status: 'Staff' })]),
        );
        const c = build();
        c.ngOnInit();
        form(c).controls['status'].setValue('MIA');
        c.updateContact();
        expect(studentService.updateStudent).not.toHaveBeenCalled();
      });
    });

    it('syncs Cognito when the group changes on an existing account', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ user_profile_created: true, user_group: 'Tutors' })]),
      );
      contactService.adminUpdateUserGroup.mockReturnValue(of({ success: true }));
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('Admins');
      c.updateContact();
      expect(contactService.adminUpdateUserGroup).toHaveBeenCalledWith(
        'ada@example.com', 'Admins',
      );
      // The contact is saved only after Cognito is updated.
      expect(contactService.updateContact).toHaveBeenCalled();
      expect((c as unknown as { updatedSuccessfully: boolean }).updatedSuccessfully).toBe(true);
    });

    it('does not save the contact when the Cognito group sync fails', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ user_profile_created: true, user_group: 'Tutors' })]),
      );
      contactService.adminUpdateUserGroup.mockReturnValue(throwError(() => new Error('x')));
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('Admins');
      c.updateContact();
      // Cognito failed → the record must not drift ahead of the real group.
      expect(contactService.updateContact).not.toHaveBeenCalled();
      expect((c as unknown as { updateError: boolean }).updateError).toBe(true);
      jest.advanceTimersByTime(1000);
    });

    it('does not touch Cognito when the group is unchanged', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ user_profile_created: true, user_group: 'Tutors' })]),
      );
      const c = build();
      c.ngOnInit();
      form(c).controls['first_name'].setValue('Renamed');
      c.updateContact();
      expect(contactService.adminUpdateUserGroup).not.toHaveBeenCalled();
      expect(contactService.updateContact).toHaveBeenCalled();
    });

    it('does not sync Cognito for a group change when no account exists', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ user_profile_created: false, user_group: 'Tutors' })]),
      );
      const c = build();
      c.ngOnInit();
      form(c).controls['user_group'].setValue('Admins');
      c.updateContact();
      expect(contactService.adminUpdateUserGroup).not.toHaveBeenCalled();
      expect(contactService.updateContact).toHaveBeenCalled();
    });
  });

  describe('dialogs and helpers', () => {
    it('navigates away after a confirmed delete', () => {
      afterClosed = true;
      const c = build();
      c.ngOnInit();
      c.openDeleteDialog();
      expect(dialog.open).toHaveBeenCalledWith(DeleteContactDialog, expect.any(Object));
      expect(router.navigate).toHaveBeenCalledWith(['/contacts']);
    });

    it('tells the delete dialog which family an extra parent belongs to', () => {
      contactService.getContact.mockReturnValue(of([fullContact({ id: 'x', family_id: 'c-1' })]));
      const c = build();
      c.ngOnInit();
      c.openDeleteDialog();
      expect(dialog.open).toHaveBeenLastCalledWith(DeleteContactDialog, expect.objectContaining({
        data: expect.objectContaining({ id: 'x', family_id: 'c-1' }),
      }));
    });

    it('stays put when the delete dialog is cancelled', () => {
      afterClosed = false;
      const c = build();
      c.ngOnInit();
      c.openDeleteDialog();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('opens the student sessions dialog', () => {
      const c = build();
      c.openSessionsDialog({ id: 's-1' } as Student);
      expect(dialog.open).toHaveBeenCalledWith(StudentSessionsDialog, {
        data: { id: 's-1' },
        width: '700px',
      });
    });

    it('resolves tutor names and never falls back to the raw id', () => {
      contactService.getStaff.mockReturnValue(
        of([
          {
            id: 't-1', first_name: 'Tess', last_name: 'Coach',
            status: StaffStatus.ACTIVE_STAFF, currently_accepting_students: true, service: Service.HIRING,
          },
        ]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.getTutorName('')).toBe('—');
      expect(c.getTutorName('t-1')).toBe('Tess Coach');
      expect(c.getTutorName('unknown')).toBe('—'); // the bug: this used to render the id
    });

    it('resolves the name of a tutor no longer accepting students (excluded from the dropdown)', () => {
      contactService.getStaff.mockReturnValue(
        of([
          {
            id: 't-full', first_name: 'Full', last_name: 'Roster',
            status: StaffStatus.ACTIVE_STAFF, currently_accepting_students: false, service: Service.HIRING,
          },
        ]),
      );
      const c = build();
      c.ngOnInit();
      // Not offered for new assignments…
      expect((c as unknown as { tutors: unknown[] }).tutors).toHaveLength(0);
      // …but existing assignments still display the name.
      expect(c.getTutorName('t-full')).toBe('Full Roster');
    });

    it('degrades to the em-dash fallback after a single failed staff load (no retries)', () => {
      let calls = 0;
      contactService.getStaff.mockReturnValue(
        defer(() => {
          calls += 1;
          return throwError(() => new Error('flaky'));
        }),
      );
      const c = build();
      c.ngOnInit();
      // Retrying a slow full-staff fetch multiplied backend load - one attempt only.
      expect(calls).toBe(1);
      expect(c.getTutorName('t-1')).toBe('—');
    });

    it('fetches a former-staff assigned tutor by id when missing from the staff list', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT, assigned_tutor_id: 'former-1' }]),
      );
      contactService.getContact.mockImplementation((id: string) =>
        id === 'former-1'
          ? of([{ id: 'former-1', first_name: 'Old', last_name: 'Tutor' }])
          : of([fullContact()]),
      );
      const c = build();
      c.ngOnInit();
      expect(contactService.getContact).toHaveBeenCalledWith('former-1');
      expect(c.getTutorName('former-1')).toBe('Old Tutor');
      // Re-running the resolution never refetches an already-fetched id.
      contactService.getContact.mockClear();
      (c as unknown as { resolveMissingTutorNames(): void }).resolveMissingTutorNames();
      expect(contactService.getContact).not.toHaveBeenCalledWith('former-1');
    });

    it('fetches a former-staff SLOT tutor so the schedule summary can name them', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([{
          id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT,
          assigned_tutor_id: 't-1',
          schedule: [
            { weekday: 'WEDNESDAY', start_time: '16:00', end_time: '16:45', tutor_id: 'slot-former' },
          ],
        }]),
      );
      contactService.getContact.mockImplementation((id: string) =>
        id === 'slot-former'
          ? of([{ id: 'slot-former', first_name: 'Maria', last_name: 'Cruz' }])
          : of([fullContact()]),
      );
      const c = build();
      c.ngOnInit();
      expect(contactService.getContact).toHaveBeenCalledWith('slot-former');
      // The summary resolver hands the widened service call a name lookup.
      c.scheduleSummary(students(c)[0]);
      const args = scheduleService.scheduleSummary.mock.calls.at(-1)!;
      expect(args[1]).toBe('t-1'); // primary tutor id
      expect((args[2] as (id: string) => string | undefined)('slot-former')).toBe('Maria');
    });

    it('shows a dash (not the id) when a former-staff tutor fetch fails', () => {
      studentService.getStudentsByContact.mockReturnValue(
        of([{ id: 's-1', contact_id: 'c-1', name: 'Pat', status: StudentStatus.ACTIVE_STUDENT, assigned_tutor_id: 'gone-1' }]),
      );
      contactService.getContact.mockImplementation((id: string) =>
        id === 'gone-1' ? throwError(() => new Error('404')) : of([fullContact()]),
      );
      const c = build();
      c.ngOnInit();
      expect(c.getTutorName('gone-1')).toBe('—');
    });

    it('wires the roster sort and paginator via the view-child setters', () => {
      const c = build();
      const ds = (c as unknown as { rosterDataSource: { sort: unknown; paginator: unknown } }).rosterDataSource;
      const sort = {} as never;
      const paginator = {} as never;
      (c as unknown as { rosterSort: unknown }).rosterSort = sort;
      (c as unknown as { rosterPaginator: unknown }).rosterPaginator = paginator;
      expect(ds.sort).toBe(sort);
      expect(ds.paginator).toBe(paginator);
      // Null setters are no-ops (the table is behind an @if).
      (c as unknown as { rosterSort: unknown }).rosterSort = undefined;
      (c as unknown as { rosterPaginator: unknown }).rosterPaginator = undefined;
      expect(ds.sort).toBe(sort);
    });

    it('handles a contact with no availability or account flag', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ availability: undefined, user_profile_created: undefined })]),
      );
      const c = build();
      c.ngOnInit();
      expect(
        (c as unknown as { accountCreated: boolean }).accountCreated,
      ).toBe(false);
    });

    it('does not attempt to delete an account with an invalid email', () => {
      contactService.getContact.mockReturnValue(
        of([fullContact({ email: 'not-an-email' })]),
      );
      const c = build();
      c.ngOnInit();
      c.deleteAccount();
      expect(contactService.adminDeleteUser).not.toHaveBeenCalled();
    });
  });

  describe('error handling', () => {
    it('swallows errors from every loader on init', () => {
      contactService.getContact.mockReturnValue(throwError(() => new Error('x')));
      contactService.getContacts.mockReturnValue(throwError(() => new Error('x')));
      studentService.getStudentsByContact.mockReturnValue(throwError(() => new Error('x')));
      studentService.getStudentsByTutor.mockReturnValue(throwError(() => new Error('x')));
      noteService.getNotesByRecipient.mockReturnValue(throwError(() => new Error('x')));
      const c = build();
      expect(() => c.ngOnInit()).not.toThrow();
    });

    it('swallows a note deletion error', () => {
      noteService.getNotesByRecipient.mockReturnValue(of([{ id: 'n-1' } as Note]));
      const c = build();
      c.ngOnInit();
      noteService.deleteNote.mockReturnValue(throwError(() => new Error('x')));
      c.deleteNoteAt(0);
      expect(notes(c).length).toBe(1); // not removed
    });

    it('swallows a note save error', () => {
      noteService.getNotesByRecipient.mockReturnValue(of([{ id: 'n-1' } as Note]));
      const c = build();
      c.ngOnInit();
      noteService.updateNote.mockReturnValue(throwError(() => new Error('x')));
      expect(() => c.saveNoteAt(0)).not.toThrow();
    });

    it('swallows a first-save error and keeps the local note editable', () => {
      const c = build();
      c.ngOnInit();
      c.addNote();
      notes(c).at(0).get('message')!.setValue('m');
      noteService.createNote.mockReturnValue(throwError(() => new Error('x')));
      c.saveNoteAt(0);
      // The note stays local (still editable) rather than being lost.
      expect(notes(c).length).toBe(1);
      expect(String(notes(c).at(0).value.id)).toMatch(/^local-/);
    });

    it('sorts notes that are missing a timestamp', () => {
      noteService.getNotesByRecipient.mockReturnValue(
        of([
          { id: 'n-1' } as Note,
          { id: 'n-2', date_time: '2026-01-01' } as Note,
          { id: 'n-3' } as Note,
        ]),
      );
      const c = build();
      c.ngOnInit();
      expect(notes(c).length).toBe(3);
    });

    it('does not submit an invalid contact form', () => {
      const c = build(); // form starts invalid (required fields empty)
      c.updateContact();
      expect(contactService.updateContact).not.toHaveBeenCalled();
    });
  });


  describe('families with several parents', () => {
    const extra = () => fullContact({ id: 'x', first_name: 'Will', family_id: 'c-1', relationship: 'Father' });
    const render = (loaded: ContactModel, id: string) => {
      contactService.getContact.mockImplementation((wanted: string) =>
        of([wanted === 'x' ? loaded : fullContact(wanted === id ? loaded : {})]));
      build(id);
      const fixture = TestBed.createComponent(Contact);
      fixture.componentInstance.id = id;
      fixture.detectChanges();
      return { c: fixture.componentInstance, el: fixture.nativeElement as HTMLElement, fixture };
    };
    const hidden = (el: HTMLElement, name: string) => el.querySelector<HTMLElement>(name)!.hidden;

    beforeEach(() => {
      isAdmin = true;
      isSupportStaff = false;
      defaults();
      router.navigate.mockClear();
    });
    afterEach(() => contactService.getContact.mockReset());

    it('the main parent has the parents block and every section', () => {
      const { el } = render(fullContact(), 'c-1');
      expect(el.querySelector('app-contact-guardians')).toBeTruthy();
      expect(el.querySelector('.family-banner')).toBeNull();
      expect(hidden(el, '.contact-tutoring')).toBe(false);
      expect(hidden(el, '.contact-billing')).toBe(false);
    });

    it('staff have no parents block', () => {
      const { el } = render(fullContact({ service: Service.HIRING }), 'c-1');
      expect(el.querySelector('app-contact-guardians')).toBeNull();
    });

    it('an extra parent points to the family instead of repeating it', () => {
      const { el } = render(extra(), 'x');
      const banner = el.querySelector('.family-banner')!;
      expect(banner.textContent!.replace(/\s+/g, ' ')).toContain('Father in the family of Ada Lovelace');
      expect(banner.textContent!.replace(/\s+/g, ' ')).toContain(
        'Status, students, billing and new emails are on that page.');
      expect(el.querySelector('app-contact-guardians')).toBeNull();
      for (const section of ['.contact-tutoring', '.contact-billing', '.contact-onboarding']) {
        expect(hidden(el, section)).toBe(true);
      }
      expect(el.querySelector('mat-select[formcontrolname="status"]')).toBeNull();
      banner.querySelector('button')!.click();
      expect(router.navigate).toHaveBeenCalledWith(['/contacts', 'c-1']);
    });

    it('still names a family whose main parent cannot be read', () => {
      contactService.getContact.mockImplementation((wanted: string) =>
        wanted === 'x' ? of([{ ...extra(), relationship: undefined }]) : throwError(() => new Error('boom')));
      build('x');
      const fixture = TestBed.createComponent(Contact);
      fixture.componentInstance.id = 'x';
      fixture.detectChanges();
      const banner = (fixture.nativeElement as HTMLElement).querySelector('.family-banner')!;
      expect(banner.textContent!.replace(/\s+/g, ' ')).toContain('Parent or guardian in the family of another contact');
    });

    it('is still an extra parent after saving', () => {
      const { c, el, fixture } = render(extra(), 'x');
      form(c).markAsDirty();
      c.updateContact();
      fixture.detectChanges();
      expect(contactService.updateContact).toHaveBeenCalled();
      expect(el.querySelector('.family-banner')).toBeTruthy();
    });
  });
});
