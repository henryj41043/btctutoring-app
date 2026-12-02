import {TestBed} from '@angular/core/testing';
import {Observable, of, throwError} from 'rxjs';
import {HttpErrorResponse} from '@angular/common/http';
import {MAT_DIALOG_DATA, MatDialogRef} from '@angular/material/dialog';
import {ManageScheduleDialog, ManageScheduleDialogData} from './manage-schedule-dialog';
import {ScheduleService} from '../services/schedule.service';
import {StudentService} from '../services/student.service';
import {ContactService} from '../services/contact.service';
import {AuthService} from '../services/auth.service';
import {Student} from '../models/student.model';
import {Contact} from '../models/contact.model';
import {ScheduleSlot} from '../utils/proration';
import {Weekday} from '../enums/weekday.enum';
import {PackageService} from '../services/package.service';
import {TEST_CATALOG_ROWS} from '../../testing/package-catalog.fixture';

const def = {monthlyCost: 728, sessionsPerWeek: 2, sessionLengthMin: 60};
const tutor = {id: 't-1', first_name: 'Tess'} as Contact;
const slots: ScheduleSlot[] = [
  {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
  {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '11:00'},
];

describe('ManageScheduleDialog', () => {
  let isAdmin: boolean;
  const dialogRef = {close: jest.fn()};
  const scheduleService = {
    resolveDef: jest.fn(),
    timeStringToMinutes: jest.fn((time: string) => {
      const [h, m] = (time ?? '').split(':').map(Number);
      return (h || 0) * 60 + (m || 0);
    }),
    addMinutesToTime: jest.fn().mockReturnValue('11:00'),
    buildOccurrences: jest.fn().mockReturnValue([{}]),
    firstLessonDate: jest.fn((start: Date) => new Date(start.getFullYear(), start.getMonth(), start.getDate())),
    findAvailabilityFailures: jest.fn().mockReturnValue([]),
    createSchedule: jest.fn(),
    updateSchedule: jest.fn(),
    deleteSchedule: jest.fn(),
    deleteFuturePendingSessions: jest.fn((..._args: unknown[]) => of(0)),
    fillAhead: jest.fn((..._args: unknown[]) => of(null)),
    findScheduleClash: jest.fn((): Observable<string | null> => of(null)),
  };
  const authService = {isAdmin: () => isAdmin};
  const studentService = {updateStudent: jest.fn()};
  const contactService = {getStaff: jest.fn(), getContact: jest.fn()};
  const packageService = {getPackages: () => of(TEST_CATALOG_ROWS)};

  const build = (data: ManageScheduleDialogData): ManageScheduleDialog => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [ManageScheduleDialog],
      providers: [
        {provide: MAT_DIALOG_DATA, useValue: data},
        {provide: MatDialogRef, useValue: dialogRef},
        {provide: ScheduleService, useValue: scheduleService},
        {provide: StudentService, useValue: studentService},
        {provide: ContactService, useValue: contactService},
        {provide: AuthService, useValue: authService},
        {provide: PackageService, useValue: packageService},
      ],
    });
    const c = TestBed.createComponent(ManageScheduleDialog).componentInstance;
    c.ngOnInit();
    return c;
  };

  /** A create-mode dialog with valid, filled slots ready to save. */
  const primedCreate = (): ManageScheduleDialog => {
    const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination'} as Student, tutor});
    c.scheduleSlots = [
      {weekday: Weekday.MONDAY, start_time: '10:00', tutor_id: null},
      {weekday: Weekday.WEDNESDAY, start_time: '10:00', tutor_id: null},
    ];
    return c;
  };

  beforeEach(() => {
    isAdmin = true;
    jest.clearAllMocks();
    scheduleService.resolveDef.mockReturnValue(def);
    scheduleService.addMinutesToTime.mockReturnValue('11:00');
    scheduleService.buildOccurrences.mockReturnValue([{}]);
    scheduleService.findAvailabilityFailures.mockReturnValue([]);
    scheduleService.findScheduleClash.mockReturnValue(of(null));
    contactService.getStaff.mockReturnValue(of([]));
    contactService.getContact.mockReturnValue(of([]));
  });

  describe('ngOnInit', () => {
    it('seeds blank slots for a new schedule (create mode)', () => {
      const c = build({student: {name: 'Pat', package: 'Determination'} as Student, tutor});
      expect(c.isEdit).toBe(false);
      expect(c.scheduleSlots).toHaveLength(2); // sessionsPerWeek
      expect(c.startDate).toBeInstanceOf(Date);
      expect(c.autoRenew).toBe(true);
    });

    it('tells where the first lesson lands when the picked start is not a lesson day', () => {
      const c = primedCreate();
      c.startDate = new Date(2026, 6, 2); // Thursday; slots Mon/Wed
      scheduleService.firstLessonDate.mockReturnValueOnce(new Date(2026, 6, 6));
      expect(c.firstLessonLabel).toBe(
        'First lesson: Mon, Jul 6. Billing starts there, so the start date will be saved as Mon, Jul 6.',
      );
      expect(scheduleService.buildOccurrences).toHaveBeenCalledWith(
        expect.arrayContaining([expect.objectContaining({weekday: Weekday.MONDAY})]), c.startDate);
      // A one-off first-week session feeds the same calculation.
      c.firstWeek = [{date: new Date(2026, 6, 3), start_time: '11:00', length_min: null, tutor_id: null}];
      scheduleService.firstLessonDate.mockReturnValueOnce(new Date(2026, 6, 3));
      expect(c.firstLessonLabel).toContain('Fri, Jul 3');
      expect(scheduleService.firstLessonDate).toHaveBeenLastCalledWith(
        c.startDate, expect.anything(), [expect.objectContaining({date: '2026-07-03'})]);
    });

    it('stays quiet when the start is a lesson day, in edit mode, or without slots', () => {
      const c = primedCreate();
      c.startDate = new Date(2026, 6, 6, 9, 15);
      expect(c.firstLessonLabel).toBe(''); // firstLessonDate returns the start itself
      c.scheduleSlots = [];
      expect(c.firstLessonLabel).toBe('');
      c.startDate = undefined;
      expect(c.firstLessonLabel).toBe('');
      const edit = build({student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor});
      edit.startDate = new Date(2026, 6, 2);
      expect(edit.firstLessonLabel).toBe('');
    });

    it('pads an existing schedule that has fewer slots than the package (edit mode)', () => {
      // Determination is 2 a week; one stored slot (a change applied without a
      // schedule) gets a blank second row.
      const c = build({student: {name: 'Pat', package: 'Determination', schedule: [slots[0]]} as Student, tutor});
      expect(c.isEdit).toBe(true);
      expect(c.scheduleSlots).toEqual([
        {weekday: Weekday.MONDAY, start_time: '10:00', tutor_id: null, length_min: null},
        {weekday: null, start_time: '', tutor_id: null, length_min: null},
      ]);
    });

    it('keeps extra slots of an existing schedule for review (edit mode)', () => {
      const three = [...slots, {weekday: Weekday.FRIDAY, start_time: '10:00', end_time: '11:00'}];
      const c = build({student: {name: 'Pat', package: 'Determination', schedule: three} as Student, tutor});
      expect(c.scheduleSlots).toHaveLength(3);
      c.save();
      expect(c.errorMessage).toContain('requires 2');
    });

    it('pre-seeds slots from an existing schedule (edit mode)', () => {
      const c = build({student: {name: 'Pat', package: 'Determination', schedule: slots, auto_renew: false} as Student, tutor});
      expect(c.isEdit).toBe(true);
      expect(c.scheduleSlots).toEqual([
        {weekday: Weekday.MONDAY, start_time: '10:00', tutor_id: null, length_min: null},
        {weekday: Weekday.WEDNESDAY, start_time: '10:00', tutor_id: null, length_min: null},
      ]);
      expect(c.autoRenew).toBe(false);
    });
  });

  describe('save validation', () => {
    it('blocks when the package is unconfigured', () => {
      scheduleService.resolveDef.mockReturnValue(null);
      const c = build({student: {name: 'Pat', package: 'Custom'} as Student, tutor});
      c.save();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toContain("isn't configured");
    });

    it('blocks when no tutor is assigned', () => {
      const c = primedCreate();
      c.tutor = undefined;
      c.save();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toContain('Assign a tutor');
    });

    it('blocks when the slot count does not match the package', () => {
      const c = primedCreate();
      c.scheduleSlots = [{weekday: Weekday.MONDAY, start_time: '10:00'}];
      c.save();
      expect(c.errorMessage).toContain('requires 2');
    });

    it('blocks when a slot is missing a day or time', () => {
      const c = primedCreate();
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: ''},
        {weekday: null, start_time: '10:00'},
      ];
      c.save();
      expect(c.errorMessage).toContain('day and start time');
    });

    it('offers start times from 6:00 AM to 11:00 PM in 15-minute steps', () => {
      const options = primedCreate().timeOptions;
      expect(options[0]).toEqual({value: '06:00', label: '6:00 AM'});
      expect(options.at(-1)).toEqual({value: '23:00', label: '11:00 PM'});
      expect(options.find(o => o.value === '22:00')!.label).toBe('10:00 PM');
      expect(options).toHaveLength(69);
    });

    it('blocks a session that would reach midnight, and allows one that ends just before', () => {
      // def: 60-minute sessions. 11:00 PM + 60 min = midnight: refused.
      const c = primedCreate();
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '10:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '23:00'},
      ];
      c.save();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toBe('A session must end before midnight. Please choose an earlier start time.');
      expect(scheduleService.findScheduleClash).not.toHaveBeenCalled();
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();

      // 10:45 PM + 60 min = 11:45 PM: fine (the client's 10-11 PM case too).
      scheduleService.createSchedule.mockReturnValue(of({id: 's-1'} as Student));
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '22:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '22:45'},
      ];
      c.save();
      expect(c.hasError).toBe(false);
      expect(scheduleService.createSchedule).toHaveBeenCalledTimes(1);
    });

    it('blocks when a start date is missing in create mode', () => {
      const c = primedCreate();
      c.startDate = undefined;
      c.save();
      expect(c.errorMessage).toContain('start date');
    });
  });

  describe('save', () => {
    it('creates a new schedule and closes with the updated student', () => {
      const updated = {id: 's-1', schedule: slots} as Student;
      scheduleService.createSchedule.mockReturnValue(of(updated));
      const c = primedCreate();
      c.autoRenew = true;
      c.save();
      expect(scheduleService.createSchedule).toHaveBeenCalled();
      const args = scheduleService.createSchedule.mock.calls.at(-1)!;
      expect(args[2]).toHaveLength(2); // finalized slots
      expect(args[2][0].end_time).toBe('11:00');
      expect(dialogRef.close).toHaveBeenCalledWith(updated);
    });

    it('updates an existing schedule via updateSchedule', () => {
      const updated = {id: 's-1', schedule: slots} as Student;
      scheduleService.updateSchedule.mockReturnValue(of(updated));
      const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor});
      c.save();
      expect(scheduleService.updateSchedule).toHaveBeenCalled();
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledWith(updated);
    });

    it('surfaces a create error', () => {
      scheduleService.createSchedule.mockReturnValue(throwError(() => new Error('x')));
      const c = primedCreate();
      c.save();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toContain('Creating the schedule failed');
    });

    it('surfaces an update error', () => {
      scheduleService.updateSchedule.mockReturnValue(throwError(() => new Error('x')));
      const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor});
      c.save();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toContain('Updating the schedule failed');
    });
  });

  describe('availability gate', () => {
    it('asks an admin to confirm an out-of-availability schedule, then persists', () => {
      scheduleService.findAvailabilityFailures.mockReturnValue([{}, {}]);
      scheduleService.createSchedule.mockReturnValue(of({} as Student));
      const c = primedCreate();
      c.save();
      expect(c.showAvailabilityConfirm).toBe(true);
      expect(c.availabilityFailCount).toBe(2);
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();

      c.confirmAvailabilityOverride();
      expect(scheduleService.createSchedule).toHaveBeenCalled();
    });

    it('falls back to "this tutor" when the tutor has no first name', () => {
      scheduleService.findAvailabilityFailures.mockReturnValue([{}]);
      const c = primedCreate();
      c.tutor = {id: 't-1'} as Contact; // no first_name
      c.save();
      expect(c.availabilityTutorName).toBe('this tutor');
    });

    it('hard-blocks a non-admin tutor on out-of-availability occurrences', () => {
      isAdmin = false;
      scheduleService.findAvailabilityFailures.mockReturnValue([{}]);
      const c = primedCreate();
      c.save();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toContain('availability');
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
    });

    it('cancelling the override clears the prompt without saving', () => {
      scheduleService.findAvailabilityFailures.mockReturnValue([{}]);
      const c = primedCreate();
      c.save();
      c.cancelAvailabilityOverride();
      expect(c.showAvailabilityConfirm).toBe(false);
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
    });
  });

  describe('delete', () => {
    it('confirms then deletes the schedule, closing with the cleared student', () => {
      const cleared = {id: 's-1', schedule: []} as Student;
      scheduleService.deleteSchedule.mockReturnValue(of(cleared));
      const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor});
      c.requestDelete();
      expect(c.showDeleteConfirm).toBe(true);
      c.confirmDelete();
      expect(scheduleService.deleteSchedule).toHaveBeenCalled();
      expect(dialogRef.close).toHaveBeenCalledWith(cleared);
    });

    it('cancelling delete keeps the schedule', () => {
      const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor});
      c.requestDelete();
      c.cancelDelete();
      expect(c.showDeleteConfirm).toBe(false);
      expect(scheduleService.deleteSchedule).not.toHaveBeenCalled();
    });

    it('surfaces a delete error', () => {
      scheduleService.deleteSchedule.mockReturnValue(throwError(() => new Error('x')));
      const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor});
      c.requestDelete();
      c.confirmDelete();
      expect(c.hasError).toBe(true);
      expect(c.errorMessage).toContain('Deleting the schedule failed');
    });
  });

  it('cancel closes the dialog with no result', () => {
    const c = primedCreate();
    c.cancel();
    expect(dialogRef.close).toHaveBeenCalledWith();
  });

  describe('pending mode (scheduled package change)', () => {
    // Pending Achieve = 3×30min sessions/week; current Determination = 2×60.
    const pendingStudent = (over: Partial<Student> = {}): Student => ({
      id: 's-1',
      name: 'Pat',
      package: 'Determination',
      schedule: [
        {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '11:00'},
      ],
      auto_renew: true,
      pending_changes: [{package: 'Achieve', effective: '2026-09-01'}],
      ...over,
    } as Student);
    const PENDING = {pendingEffective: '2026-09-01'};

    const primedPending = (over: Partial<Student> = {}): ManageScheduleDialog => {
      const c = build({student: pendingStudent(over), tutor, ...PENDING});
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '09:00', tutor_id: null},
        {weekday: Weekday.TUESDAY, start_time: '09:00', tutor_id: null},
        {weekday: Weekday.THURSDAY, start_time: '09:00', tutor_id: null},
      ];
      return c;
    };

    beforeEach(() => {
      studentService.updateStudent.mockReturnValue(of({}));
      scheduleService.addMinutesToTime.mockReturnValue('09:30');
    });

    it('resolves the def from the PENDING package, not the current one', () => {
      const c = build({student: pendingStudent(), tutor, ...PENDING});
      expect(scheduleService.resolveDef).not.toHaveBeenCalled();
      expect(c.def).toEqual({monthlyCost: 546, sessionsPerWeek: 3, sessionLengthMin: 30});
      // Seeded to the pending def's slot count with blank rows.
      expect(c.scheduleSlots).toHaveLength(3);
    });

    it('seeds from an existing pending_schedule', () => {
      const c = build({
        student: pendingStudent({
          pending_changes: [{
            package: 'Achieve', effective: '2026-09-01',
            schedule: [{weekday: Weekday.FRIDAY, start_time: '14:00', end_time: '14:30'}],
          }],
        }),
        tutor,
        ...PENDING,
      });
      expect(c.scheduleSlots[0]).toEqual(
        {weekday: Weekday.FRIDAY, start_time: '14:00', tutor_id: null, length_min: null});
      expect(c.scheduleSlots).toHaveLength(3); // padded to the pending def
    });

    it('validates the slot count against the pending package', () => {
      const c = build({student: pendingStudent(), tutor, ...PENDING});
      c.scheduleSlots = [{weekday: Weekday.MONDAY, start_time: '09:00', tutor_id: null}];
      c.save();
      expect(c.errorMessage).toBe('Achieve requires 3 session(s) per week.');
      expect(studentService.updateStudent).not.toHaveBeenCalled();
    });

    it.each([
      ['before the change begins', new Date(2026, 7, 10, 9, 0), new Date(2026, 8, 1)],
      ['once the change has begun', new Date(2026, 8, 20, 9, 0), new Date(2026, 8, 20, 9, 0)],
    ])('refills from the change\'s first day or today, whichever is later (%s)', (_name, clock, expected) => {
      jest.useFakeTimers().setSystemTime(clock);
      try {
        const c = primedPending();
        c.save();
        expect(scheduleService.fillAhead).toHaveBeenCalledTimes(1);
        expect(scheduleService.fillAhead.mock.calls[0][1]).toEqual(expected);
        // The same instant bounds the sessions removed before the refill.
        expect(scheduleService.deleteFuturePendingSessions.mock.calls[0][1]).toEqual(clock);
      } finally {
        jest.useRealTimers();
      }
    });

    it('saves ONLY that change\'s schedule inside pending_changes — no sessions, no live-schedule fields', () => {
      const c = primedPending({
        pending_changes: [
          {package: 'Achieve', effective: '2026-09-01'},
          {package: 'Excel', effective: '2027-01-01', schedule: [{weekday: Weekday.FRIDAY, start_time: '14:00', end_time: '14:45'}]},
        ],
      });
      c.save();
      expect(studentService.updateStudent).toHaveBeenCalledTimes(1);
      const payload = studentService.updateStudent.mock.calls[0][0] as Student;
      const slots = [
        {weekday: Weekday.MONDAY, start_time: '09:00', end_time: '09:30'},
        {weekday: Weekday.TUESDAY, start_time: '09:00', end_time: '09:30'},
        {weekday: Weekday.THURSDAY, start_time: '09:00', end_time: '09:30'},
      ];
      expect(payload.pending_changes).toEqual([
        {package: 'Achieve', effective: '2026-09-01', schedule: slots},
        {package: 'Excel', effective: '2027-01-01', schedule: [{weekday: Weekday.FRIDAY, start_time: '14:00', end_time: '14:45'}]},
      ]);
      expect('pending_schedule' in payload).toBe(false);
      // The live schedule and its owners are untouched.
      expect(payload.schedule).toEqual(pendingStudent().schedule);
      expect(payload.auto_renew).toBe(true);
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
      expect(scheduleService.updateSchedule).not.toHaveBeenCalled();
      expect(scheduleService.deleteSchedule).not.toHaveBeenCalled();
      // Sessions already generated for this change's months (Sep 1 up to the
      // next change on Jan 1) are dropped before the save, then refilled.
      expect(scheduleService.deleteFuturePendingSessions).toHaveBeenCalledWith(
        's-1', expect.any(Date), {from: new Date(2026, 8, 1), to: new Date(2027, 0, 1)});
      expect(scheduleService.fillAhead).toHaveBeenCalledWith(
        expect.objectContaining({pending_changes: payload.pending_changes}), expect.any(Date));
      const deleteOrder = scheduleService.deleteFuturePendingSessions.mock.invocationCallOrder[0];
      const saveOrder = studentService.updateStudent.mock.invocationCallOrder[0];
      const fillOrder = scheduleService.fillAhead.mock.invocationCallOrder[0];
      expect(deleteOrder).toBeLessThan(saveOrder);
      expect(saveOrder).toBeLessThan(fillOrder);
      expect(dialogRef.close).toHaveBeenCalledWith(
        expect.objectContaining({pending_changes: payload.pending_changes}),
      );
    });

    it('the last change has an open-ended cleanup window', () => {
      const c = primedPending({
        pending_changes: [{package: 'Achieve', effective: '2026-09-01'}],
      });
      c.save();
      expect(scheduleService.deleteFuturePendingSessions).toHaveBeenCalledWith(
        's-1', expect.any(Date), {from: new Date(2026, 8, 1), to: undefined});
    });

    it('a failed cleanup before the save surfaces the error and saves nothing', () => {
      scheduleService.deleteFuturePendingSessions.mockReturnValueOnce(throwError(() => new Error('x')));
      const c = primedPending();
      c.save();
      expect(studentService.updateStudent).not.toHaveBeenCalled();
      expect(c.errorMessage).toBe('Saving the pending schedule failed.');
      expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('a change that no longer exists blocks with a message (no def, no save)', () => {
      const c = build({student: pendingStudent(), tutor, pendingEffective: '2028-01-01'});
      expect(c.missingChange).toBe(true);
      expect(c.def).toBeNull();
      expect(c.pendingNote).toBeNull();
      expect(c.packageLabel).toBe('');
      expect(c.isCustomPackage).toBe(false);
      c.save();
      expect(studentService.updateStudent).not.toHaveBeenCalled();
    });

    it('edits a legacy single change (read fallback) and writes the list back', () => {
      const c = primedPending({
        pending_changes: undefined,
        pending_package: 'Achieve',
        pending_package_effective: '2026-09-01',
      });
      expect(c.def).toEqual({monthlyCost: 546, sessionsPerWeek: 3, sessionLengthMin: 30});
      c.save();
      const payload = studentService.updateStudent.mock.calls[0][0] as Student;
      expect(payload.pending_changes![0].package).toBe('Achieve');
      expect(payload.pending_changes![0].schedule).toHaveLength(3);
    });

    it('anchors the availability check at the effective date', () => {
      const c = primedPending();
      c.save();
      const anchor = scheduleService.buildOccurrences.mock.calls.at(-1)![1] as Date;
      expect(anchor.getFullYear()).toBe(2026);
      expect(anchor.getMonth()).toBe(8); // September
      expect(anchor.getDate()).toBe(1);
    });

    it('availability failures surface the admin override, then save', () => {
      scheduleService.findAvailabilityFailures.mockReturnValueOnce([{}, {}]);
      isAdmin = true;
      const c = primedPending();
      c.save();
      expect(c.showAvailabilityConfirm).toBe(true);
      expect(studentService.updateStudent).not.toHaveBeenCalled();
      c.confirmAvailabilityOverride();
      expect(studentService.updateStudent).toHaveBeenCalledTimes(1);
    });

    it('does not require a start date in pending mode', () => {
      const c = primedPending();
      c.startDate = undefined;
      c.save();
      expect(studentService.updateStudent).toHaveBeenCalled();
      expect(c.hasError).toBe(false);
    });

    it('falls back to today as the availability anchor when the effective date is malformed', () => {
      const c = build({
        student: pendingStudent({pending_changes: [{package: 'Achieve', effective: 'garbage'}]}),
        tutor,
        pendingEffective: 'garbage',
      });
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '09:00', tutor_id: null},
        {weekday: Weekday.TUESDAY, start_time: '09:00', tutor_id: null},
        {weekday: Weekday.THURSDAY, start_time: '09:00', tutor_id: null},
      ];
      c.save();
      const anchor = scheduleService.buildOccurrences.mock.calls.at(-1)![1] as Date;
      expect(anchor.toDateString()).toBe(new Date().toDateString());
      expect(studentService.updateStudent).toHaveBeenCalled();
    });

    it('surfaces a failed pending save and stays open', () => {
      studentService.updateStudent.mockReturnValue(throwError(() => new Error('boom')));
      const c = primedPending();
      c.save();
      expect(c.errorMessage).toBe('Saving the pending schedule failed.');
      expect(dialogRef.close).not.toHaveBeenCalled();
    });

    it('an unconfigured pending CUSTOM blocks with the package error', () => {
      const c = build({
        student: pendingStudent({pending_changes: [{package: 'Custom', effective: '2026-09-01'}]}),
        tutor,
        ...PENDING,
      });
      expect(c.def).toBeNull();
      c.save();
      expect(c.hasError).toBe(true);
      expect(studentService.updateStudent).not.toHaveBeenCalled();
    });
  });

  describe('per-slot tutors', () => {
    const maria = {id: 't-2', first_name: 'Maria', last_name: 'Cruz',
      status: 'Staff', service: 'Hiring', is_tutor: true} as Contact;
    const former = {id: 't-old', first_name: 'Gone'} as Contact;

    beforeEach(() => {
      contactService.getStaff.mockReturnValue(of([
        maria,
        {id: 't-x', first_name: 'NotTutor', status: 'Staff', service: 'Hiring', is_tutor: false} as Contact,
        {id: 't-y', first_name: 'Left', status: 'Former Staff', service: 'Hiring'} as Contact,
      ]));
      scheduleService.updateSchedule.mockReturnValue(of({} as Student));
      scheduleService.createSchedule.mockReturnValue(of({} as Student));
    });

    it('offers only active tutors as overrides', () => {
      const c = primedCreate();
      expect(c.tutorOptions.map(t => t.id)).toEqual(['t-2']);
    });

    it('fetches a former slot tutor individually so their override renders', () => {
      contactService.getContact.mockReturnValue(of([former]));
      const c = build({
        student: {
          id: 's-1', name: 'Pat', package: 'Determination',
          schedule: [
            {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00', tutor_id: 't-old'},
            {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '11:00'},
          ],
        } as Student,
        tutor,
      });
      expect(contactService.getContact).toHaveBeenCalledWith('t-old');
      expect(c.tutorOptions.some(t => t.id === 't-old')).toBe(true);
      expect(c.scheduleSlots[0].tutor_id).toBe('t-old');
    });

    it('save includes tutor_id only when set — a null override omits the key', () => {
      const c = build({
        student: {
          id: 's-1', name: 'Pat', package: 'Determination',
          schedule: [
            {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
            {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '11:00'},
          ],
        } as Student,
        tutor,
      });
      c.scheduleSlots[1].tutor_id = 't-2';
      c.save();
      const slotsArg = scheduleService.updateSchedule.mock.calls.at(-1)![2] as ScheduleSlot[];
      // Nested null is rejected by dynamoose — the key must be ABSENT.
      expect('tutor_id' in (slotsArg[0] as object)).toBe(false);
      expect(slotsArg[1].tutor_id).toBe('t-2');
      // The resolvable-staff map rides along for denormalized names.
      const mapArg = scheduleService.updateSchedule.mock.calls.at(-1)![4] as Map<string, Contact>;
      expect(mapArg.get('t-2')).toBe(maria);
    });

    it('availability failures report per effective tutor', () => {
      isAdmin = true;
      scheduleService.findAvailabilityFailures
        .mockReturnValueOnce([])        // primary group passes
        .mockReturnValueOnce([{}, {}]); // Maria's group fails twice
      const c = primedCreate();
      c.scheduleSlots[1].tutor_id = 't-2';
      c.save();
      expect(c.showAvailabilityConfirm).toBe(true);
      expect(c.availabilityMessage).toBe("2 session(s) fall outside Maria's availability");
      expect(scheduleService.findAvailabilityFailures).toHaveBeenCalledTimes(2);
      // Confirm proceeds through the same override flow.
      c.confirmAvailabilityOverride();
      expect(scheduleService.createSchedule).toHaveBeenCalled();
    });

    it('non-admins hard-fail on a secondary tutor availability clash', () => {
      isAdmin = false;
      scheduleService.findAvailabilityFailures
        .mockReturnValueOnce([])
        .mockReturnValueOnce([{}]);
      const c = primedCreate();
      c.scheduleSlots[1].tutor_id = 't-2';
      c.save();
      expect(c.showAvailabilityConfirm).toBe(false);
      expect(c.errorMessage).toBe("1 session(s) fall outside Maria's availability.");
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
    });

    it('pending mode carries slot tutors into pending_schedule', () => {
      studentService.updateStudent.mockReturnValue(of({}));
      scheduleService.addMinutesToTime.mockReturnValue('09:30');
      const c = build({
        student: {
          id: 's-1', name: 'Pat', package: 'Determination',
          pending_changes: [{package: 'Achieve', effective: '2026-09-01'}],
        } as Student,
        tutor,
        pendingEffective: '2026-09-01',
      });
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '09:00', tutor_id: 't-2'},
        {weekday: Weekday.TUESDAY, start_time: '09:00', tutor_id: null},
        {weekday: Weekday.THURSDAY, start_time: '09:00', tutor_id: null},
      ];
      c.save();
      const payload = studentService.updateStudent.mock.calls[0][0] as Student;
      expect(payload.pending_changes![0].schedule![0].tutor_id).toBe('t-2');
      expect('tutor_id' in (payload.pending_changes![0].schedule![1] as object)).toBe(false);
    });
  });

  describe('per-slot lengths (CUSTOM packages)', () => {
    const customStudent = (over: Partial<Student> = {}): Student => ({
      id: 's-1', name: 'Pat', package: 'Custom',
      custom_monthly_cost: 400, custom_sessions_per_week: 2, custom_session_length_min: 30,
      ...over,
    } as Student);
    const customDef = {monthlyCost: 400, sessionsPerWeek: 2, sessionLengthMin: 30};

    beforeEach(() => {
      scheduleService.resolveDef.mockReturnValue(customDef);
      scheduleService.addMinutesToTime.mockImplementation(
        (start: string, minutes: number) => {
          const [h, m] = start.split(':').map(Number);
          const total = h * 60 + m + minutes;
          return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
        });
      scheduleService.updateSchedule.mockReturnValue(of({} as Student));
      scheduleService.createSchedule.mockReturnValue(of({} as Student));
    });

    it('saves each slot with its own length, default when unset', () => {
      const c = build({student: customStudent(), tutor});
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '10:00', tutor_id: null, length_min: 45},
        {weekday: Weekday.WEDNESDAY, start_time: '10:00', tutor_id: null, length_min: null},
      ];
      c.save();
      const slotsArg = scheduleService.createSchedule.mock.calls.at(-1)![2] as ScheduleSlot[];
      expect(slotsArg[0].end_time).toBe('10:45'); // per-slot 45
      expect(slotsArg[1].end_time).toBe('10:30'); // default 30
    });

    it("derives an existing slot's length on load, null when it matches the default", () => {
      const c = build({
        student: customStudent({
          schedule: [
            {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '10:45'},
            {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '10:30'},
          ],
        }),
        tutor,
      });
      expect(c.scheduleSlots[0].length_min).toBe(45);
      expect(c.scheduleSlots[1].length_min).toBeNull(); // equals the default
    });

    it('fixed packages ignore any stray length and always use the package length', () => {
      scheduleService.resolveDef.mockReturnValue(def); // Determination 60 min
      const c = build({student: {id: 's-1', name: 'Pat', package: 'Determination',
        schedule: slots} as Student, tutor});
      expect(c.isCustomPackage).toBe(false);
      c.scheduleSlots[0].length_min = 45; // not reachable via UI; must be inert
      c.save();
      const slotsArg = scheduleService.updateSchedule.mock.calls.at(-1)![2] as ScheduleSlot[];
      expect(slotsArg[0].end_time).toBe('11:00'); // 60-min package length
    });

    it('pending mode offers per-slot lengths when the PENDING package is CUSTOM', () => {
      studentService.updateStudent.mockReturnValue(of({}));
      const c = build({
        student: customStudent({
          package: 'Determination',
          pending_changes: [{
            package: 'Custom', effective: '2026-10-01',
            custom_monthly_cost: 400, custom_sessions_per_week: 2, custom_session_length_min: 30,
          }],
        }),
        tutor,
        pendingEffective: '2026-10-01',
      });
      expect(c.isCustomPackage).toBe(true);
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '09:00', tutor_id: null, length_min: 45},
        {weekday: Weekday.TUESDAY, start_time: '09:00', tutor_id: null, length_min: null},
      ];
      c.save();
      const payload = studentService.updateStudent.mock.calls[0][0] as Student;
      expect(payload.pending_changes![0].schedule![0].end_time).toBe('09:45');
      expect(payload.pending_changes![0].schedule![1].end_time).toBe('09:30');
    });
  });

  describe('first-week sessions', () => {
    const start = new Date(2026, 8, 11); // Fri Sept 11 2026
    const view = (c: ManageScheduleDialog) =>
      c as unknown as {
        showFirstWeek: boolean;
        storedFirstWeek: string[];
        firstWeekMin: Date | null;
        firstWeekMax: Date | null;
      };
    const primed = (): ManageScheduleDialog => {
      const c = primedCreate();
      c.startDate = start;
      scheduleService.createSchedule.mockReturnValue(of({id: 's-1'} as Student));
      // The real helper: end time = start + minutes.
      scheduleService.addMinutesToTime.mockImplementation((time: string, minutes: number) => {
        const [h, m] = time.split(':').map(Number);
        const total = h * 60 + m + minutes;
        return `${String(Math.floor(total / 60)).padStart(2, '0')}:${String(total % 60).padStart(2, '0')}`;
      });
      return c;
    };
    const sent = (): unknown[] => scheduleService.createSchedule.mock.calls.at(-1)![6];

    it('are offered only when a schedule is first set up', () => {
      expect(view(primedCreate()).showFirstWeek).toBe(true);
      expect(view(build({
        student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor,
      })).showFirstWeek).toBe(false);
      expect(view(build({
        student: {
          id: 's-1', name: 'Pat', package: 'Determination',
          pending_changes: [{package: 'Succeed', effective: '2026-10-01'}],
        } as Student,
        tutor, pendingEffective: '2026-10-01',
      })).showFirstWeek).toBe(false);
    });

    it('are limited to the start date and the six days after it', () => {
      const c = primed();
      expect(view(c).firstWeekMin).toEqual(new Date(2026, 8, 11));
      expect(view(c).firstWeekMax).toEqual(new Date(2026, 8, 17));
      c.startDate = new Date(2026, 8, 28, 15, 30);
      expect(view(c).firstWeekMin).toEqual(new Date(2026, 8, 28));
      expect(view(c).firstWeekMax).toEqual(new Date(2026, 9, 4));
      c.startDate = undefined;
      expect(view(c).firstWeekMin).toBeNull();
      expect(view(c).firstWeekMax).toBeNull();
    });

    it('rows are added blank and removed by position', () => {
      const c = primed();
      c.addFirstWeekSession();
      c.addFirstWeekSession();
      expect(c.firstWeek).toEqual([
        {date: null, start_time: '', length_min: null, tutor_id: null},
        {date: null, start_time: '', length_min: null, tutor_id: null},
      ]);
      c.firstWeek[1].start_time = '11:00';
      c.removeFirstWeekSession(0);
      expect(c.firstWeek).toEqual([{date: null, start_time: '11:00', length_min: null, tutor_id: null}]);
    });

    it('a schedule without one-offs sends an empty list', () => {
      const c = primed();
      c.save();
      expect(sent()).toEqual([]);
    });

    it('sends each one-off with its end time, and a tutor only when chosen', () => {
      const c = primed();
      c.firstWeek = [
        {date: new Date(2026, 8, 12, 9, 30), start_time: '11:00', length_min: null, tutor_id: null},
        {date: new Date(2026, 8, 17), start_time: '09:15', length_min: 30, tutor_id: 't-2'},
        {date: new Date(2026, 8, 11), start_time: '16:00', length_min: null, tutor_id: ''},
      ];
      c.save();
      // The package default is 60 minutes.
      expect(sent()).toEqual([
        {date: '2026-09-12', start_time: '11:00', end_time: '12:00'},
        {date: '2026-09-17', start_time: '09:15', end_time: '09:45', tutor_id: 't-2'},
        {date: '2026-09-11', start_time: '16:00', end_time: '17:00'},
      ]);
      expect(dialogRef.close).toHaveBeenCalledWith({id: 's-1'});
    });

    it('pads single-digit months and days', () => {
      const c = primed();
      c.startDate = new Date(2027, 0, 4);
      c.firstWeek = [{date: new Date(2027, 0, 5), start_time: '11:00', length_min: null, tutor_id: null}];
      c.save();
      expect((sent()[0] as {date: string}).date).toBe('2027-01-05');
    });

    it('blocks an incomplete row', () => {
      const c = primed();
      c.firstWeek = [{date: null, start_time: '11:00', length_min: null, tutor_id: null}];
      c.save();
      expect(c.errorMessage).toBe('Please choose a date and start time for every first-week session.');
      c.firstWeek = [{date: new Date(2026, 8, 12), start_time: '', length_min: null, tutor_id: null}];
      c.save();
      expect(c.errorMessage).toBe('Please choose a date and start time for every first-week session.');
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
    });

    it('blocks a first-week session that would reach midnight', () => {
      const c = primed();
      c.firstWeek = [{date: new Date(2026, 8, 12), start_time: '23:00', length_min: null, tutor_id: null}];
      c.save();
      expect(c.errorMessage).toBe('A session must end before midnight. Please choose an earlier start time.');
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
      // 59 minutes past 11:00 PM is the last minute of the day: allowed.
      c.firstWeek = [{date: new Date(2026, 8, 12), start_time: '23:00', length_min: 59, tutor_id: null}];
      c.save();
      expect(c.hasError).toBe(false);
      expect(scheduleService.createSchedule).toHaveBeenCalledTimes(1);
    });

    it('blocks a date outside the start week', () => {
      const c = primed();
      for (const date of [new Date(2026, 8, 10), new Date(2026, 8, 18)]) {
        c.firstWeek = [{date, start_time: '11:00', length_min: null, tutor_id: null}];
        c.save();
        expect(c.errorMessage).toBe('A first-week session must fall within seven days of the start date.');
      }
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
    });

    it('the regular schedule is validated first', () => {
      const c = primed();
      c.scheduleSlots = [{weekday: Weekday.MONDAY, start_time: '10:00'}] as never;
      c.firstWeek = [{date: null, start_time: '', length_min: null, tutor_id: null}];
      c.save();
      expect(c.errorMessage).toContain('requires 2');
    });

    it('editing never sends or re-enters them; stored ones are listed read-only', () => {
      const updated = {id: 's-1'} as Student;
      scheduleService.updateSchedule.mockReturnValue(of(updated));
      const c = build({
        student: {
          id: 's-1', name: 'Pat', package: 'Determination', schedule: slots,
          first_week_sessions: [
            {date: '2026-09-12', start_time: '11:00', end_time: '12:00'},
            {date: 'soon', start_time: '23:30', end_time: '23:59'},
          ],
        } as Student,
        tutor,
      });
      expect(view(c).storedFirstWeek).toEqual(['Sat, Sep 12, 11:00 AM', 'soon, 23:30']);
      c.firstWeek = [{date: null, start_time: '', length_min: null, tutor_id: null}];
      c.save();
      expect(scheduleService.updateSchedule).toHaveBeenCalled();
      expect(scheduleService.updateSchedule.mock.calls.at(-1)).toHaveLength(5);
    });

    it('lists nothing when none are stored, in create mode, or in pending mode', () => {
      expect(view(build({
        student: {id: 's-1', name: 'Pat', package: 'Determination', schedule: slots} as Student, tutor,
      })).storedFirstWeek).toEqual([]);
      const stored = [{date: '2026-09-12', start_time: '11:00', end_time: '12:00'}];
      expect(view(build({
        student: {id: 's-1', name: 'Pat', package: 'Determination', first_week_sessions: stored} as Student, tutor,
      })).storedFirstWeek).toEqual([]);
      expect(view(build({
        student: {
          id: 's-1', name: 'Pat', package: 'Determination', schedule: slots, first_week_sessions: stored,
          pending_changes: [{package: 'Succeed', effective: '2026-10-01'}],
        } as Student,
        tutor, pendingEffective: '2026-10-01',
      })).storedFirstWeek).toEqual([]);
    });
  });
  describe('overlap pre-check', () => {
    const editStudent = (over: Partial<Student> = {}) =>
      ({id: 's-1', name: 'Pat', package: 'Determination', schedule: slots, ...over}) as Student;

    it('stops a new schedule that overlaps a booked session, before anything is written', () => {
      scheduleService.findScheduleClash.mockReturnValue(of('Tess already has a session with Graham on Mon, Nov 16, 10:00 AM.'));
      const c = primedCreate();
      c.save();
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
      expect(c.hasError).toBe(true);
      expect(c.saving).toBe(false);
      expect(c.errorMessage).toBe('Tess already has a session with Graham on Mon, Nov 16, 10:00 AM.');
      const [, , checked, , window, replaces] = scheduleService.findScheduleClash.mock.calls.at(-1)! as unknown[];
      expect(checked).toHaveLength(2);
      expect((window as {from: Date}).from).toBe(c.startDate);
      expect(replaces).toBe('none');
    });

    it('stops when the booked sessions cannot be read', () => {
      scheduleService.findScheduleClash.mockReturnValue(throwError(() => new Error('down')));
      const c = primedCreate();
      c.save();
      expect(scheduleService.createSchedule).not.toHaveBeenCalled();
      expect(c.saving).toBe(false);
      expect(c.errorMessage).toContain('could not be checked for overlapping sessions');
    });

    it("an edit checks from today up to the next scheduled change, replacing the student's series", () => {
      scheduleService.updateSchedule.mockReturnValue(of({} as Student));
      const c = build({
        student: editStudent({pending_changes: [{package: 'Achieve', effective: '2099-02-01'}, {package: 'Excel', effective: '2001-01-01'}]}),
        tutor,
      });
      c.save();
      const [, , , , window, replaces] = scheduleService.findScheduleClash.mock.calls.at(-1)! as unknown[];
      expect(replaces).toBe('series');
      expect((window as {to?: Date}).to).toEqual(new Date(2099, 1, 1));
      expect(scheduleService.updateSchedule).toHaveBeenCalled();
    });

    it("shows the service's refusal when the save itself is refused", () => {
      scheduleService.updateSchedule.mockReturnValue(
        throwError(() => new HttpErrorResponse({status: 409, error: {message: 'Pat already has a make-up.'}})));
      const c = build({student: editStudent(), tutor});
      c.save();
      expect(c.errorMessage).toBe('Pat already has a make-up.');
    });

    it("a pending change checks its own window and replaces the student's tutoring sessions there", () => {
      studentService.updateStudent.mockReturnValue(of({}));
      const c = build({
        student: editStudent({pending_changes: [{package: 'Determination', effective: '2099-03-01'}, {package: 'Excel', effective: '2099-06-01'}]}),
        tutor,
        pendingEffective: '2099-03-01',
      });
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '10:00', tutor_id: null},
        {weekday: Weekday.WEDNESDAY, start_time: '10:00', tutor_id: null},
      ];
      c.save();
      const [, , , , window, replaces] = scheduleService.findScheduleClash.mock.calls.at(-1)! as unknown[];
      expect(replaces).toBe('tutoring');
      expect(window).toEqual({from: new Date(2099, 2, 1), to: new Date(2099, 5, 1)});
    });

    it('a pending change already in effect checks from now', () => {
      studentService.updateStudent.mockReturnValue(of({}));
      const c = build({
        student: editStudent({pending_changes: [{package: 'Determination', effective: '2001-03-01'}]}),
        tutor,
        pendingEffective: '2001-03-01',
      });
      c.scheduleSlots = [
        {weekday: Weekday.MONDAY, start_time: '10:00', tutor_id: null},
        {weekday: Weekday.WEDNESDAY, start_time: '10:00', tutor_id: null},
      ];
      c.save();
      const [, , , , window] = scheduleService.findScheduleClash.mock.calls.at(-1)! as unknown[];
      expect((window as {from: Date}).from.getFullYear()).toBeGreaterThan(2001);
    });
  });
});
