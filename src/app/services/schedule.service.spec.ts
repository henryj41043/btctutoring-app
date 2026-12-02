import {TestBed} from '@angular/core/testing';
import {of, throwError} from 'rxjs';
import {ScheduleService} from './schedule.service';
import {SessionsService} from './sessions.service';
import {StudentService} from './student.service';
import {Student} from '../models/student.model';
import {TEST_CATALOG} from '../../testing/package-catalog.fixture';
import {Contact} from '../models/contact.model';
import {Session} from '../models/session.model';
import {ScheduleSlot} from '../utils/proration';
import {Weekday} from '../enums/weekday.enum';
import {SessionStatus} from '../enums/session-status.enum';
import {SessionType} from '../enums/session-type.enum';
import { StudentStatus } from '../enums/student-status.enum';
import { StaffStatus } from '../enums/staff-status.enum';

const tutor = (over: Partial<Contact> = {}): Contact =>
  ({
    id: 't-1',
    first_name: 'Tess',
    status: StaffStatus.ACTIVE_STAFF,
    availability: [{days: Object.values(Weekday), start_time: '09:00', end_time: '17:00'}],
    ...over,
  }) as Contact;

const student = (over: Partial<Student> = {}): Student =>
  ({
    id: 's-1',
    name: 'Pat',
    status: StudentStatus.ACTIVE_STUDENT,
    assigned_tutor_id: 't-1',
    package: 'Determination', // 2/week, 60 min
    make_up_minutes: 0,
    ...over,
  }) as Student;

const slots: ScheduleSlot[] = [
  {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
  {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '11:00'},
];

describe('ScheduleService', () => {
  const sessionsService = {
    createSessions: jest.fn(),
    getSessionsByStudent: jest.fn(),
    getSessionsByTutor: jest.fn(),
    deleteSession: jest.fn(),
    fillHorizon: jest.fn(),
  };
  const studentService = {updateStudent: jest.fn()};
  let service: ScheduleService;

  beforeEach(() => {
    jest.clearAllMocks();
    TestBed.configureTestingModule({
      providers: [
        ScheduleService,
        {provide: SessionsService, useValue: sessionsService},
        {provide: StudentService, useValue: studentService},
      ],
    });
    service = TestBed.inject(ScheduleService);
    sessionsService.fillHorizon.mockReturnValue(of({sessionsCreated: 0}));
  });

  describe('time helpers', () => {
    it('converts HH:mm to minutes (and tolerates blanks)', () => {
      expect(service.timeStringToMinutes('10:30')).toBe(630);
      expect(service.timeStringToMinutes('00:00')).toBe(0);
      expect(service.timeStringToMinutes('')).toBe(0);
    });

    it('adds minutes to a time, wrapping the day', () => {
      expect(service.addMinutesToTime('10:00', 60)).toBe('11:00');
      expect(service.addMinutesToTime('10:15', 50)).toBe('11:05');
      expect(service.addMinutesToTime('23:30', 60)).toBe('00:30');
    });

    it('pins a date+time to the Eastern wall clock (host-TZ independent)', () => {
      // Jul 1 2026 13:45 EDT (UTC-4) = 17:45Z — the same instant whether this
      // runs on a UTC CI runner or an Eastern dev machine.
      const d = service.atTime(new Date(2026, 6, 1), '13:45');
      expect(d.toISOString()).toBe('2026-07-01T17:45:00.000Z');
      // EST (UTC-5) in January.
      expect(service.atTime(new Date(2026, 0, 7), '13:45').toISOString()).toBe(
        '2026-01-07T18:45:00.000Z',
      );
    });

    it('formats a 12-hour label', () => {
      expect(service.formatTime12('10:00')).toBe('10:00 AM');
      expect(service.formatTime12('13:05')).toBe('1:05 PM');
      expect(service.formatTime12('00:30')).toBe('12:30 AM');
      expect(service.formatTime12('12:00')).toBe('12:00 PM');
    });
  });

  describe('package + summary', () => {
    it('resolves a configured package def', () => {
      expect(service.resolveDef(student(), TEST_CATALOG)).toEqual({
        monthlyCost: 728, sessionsPerWeek: 2, sessionLengthMin: 60,
      });
    });

    it('returns null for an unconfigured custom package', () => {
      expect(service.resolveDef(student({package: 'Custom'}), TEST_CATALOG)).toBeNull();
    });

    it('summarizes a schedule into day + time labels', () => {
      expect(service.scheduleSummary(slots)).toEqual(['Mon 10:00 AM', 'Wed 10:00 AM']);
      expect(service.scheduleSummary(undefined)).toEqual([]);
    });

    it('appends the slot tutor name only for resolvable overrides', () => {
      const mixed: ScheduleSlot[] = [
        {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '16:00', end_time: '16:45', tutor_id: 't-2'},
        {weekday: Weekday.FRIDAY, start_time: '09:00', end_time: '10:00', tutor_id: 't-ghost'},
        // Redundant override naming the primary gets no suffix.
        {weekday: Weekday.THURSDAY, start_time: '09:00', end_time: '10:00', tutor_id: 't-1'},
      ];
      const names = new Map([['t-2', 'Maria']]);
      expect(service.scheduleSummary(mixed, 't-1', id => names.get(id))).toEqual([
        'Mon 10:00 AM',
        'Wed 4:00 PM (Maria)',
        'Fri 9:00 AM', // unresolvable name -> suffix omitted
        'Thu 9:00 AM',
      ]);
      // Legacy 1-arg calls never suffix.
      expect(service.scheduleSummary(mixed)).toEqual([
        'Mon 10:00 AM', 'Wed 4:00 PM', 'Fri 9:00 AM', 'Thu 9:00 AM',
      ]);
    });
  });

  describe('occurrence generation', () => {
    // July 2026: Mondays 6,13,20,27; Wednesdays 1,8,15,22,29.
    it('lists each weekday occurrence from the start through end of month', () => {
      const mondays = service.generateMonthOccurrences(new Date(2026, 6, 1), Weekday.MONDAY);
      expect(mondays.map(d => d.getDate())).toEqual([6, 13, 20, 27]);
      const weds = service.generateMonthOccurrences(new Date(2026, 6, 1), Weekday.WEDNESDAY);
      expect(weds.map(d => d.getDate())).toEqual([1, 8, 15, 22, 29]);
    });

    it('only counts occurrences on or after the start date', () => {
      const mondays = service.generateMonthOccurrences(new Date(2026, 6, 14), Weekday.MONDAY);
      expect(mondays.map(d => d.getDate())).toEqual([20, 27]);
    });

    it('builds occurrences across every slot', () => {
      const occ = service.buildOccurrences(slots, new Date(2026, 6, 1));
      expect(occ.length).toBe(9); // 4 Mondays + 5 Wednesdays
    });
  });

  describe('availability', () => {
    it('passes when the tutor has no availability set', () => {
      expect(service.isDateTimeWithinAvailability(tutor({availability: []}), new Date(2026, 6, 1), 600, 660)).toBe(true);
      expect(service.isDateTimeWithinAvailability(undefined, new Date(2026, 6, 1), 600, 660)).toBe(true);
    });

    it('passes inside and fails outside an availability block', () => {
      const t = tutor();
      expect(service.isDateTimeWithinAvailability(t, new Date(2026, 6, 1), 600, 660)).toBe(true); // 10–11
      expect(service.isDateTimeWithinAvailability(t, new Date(2026, 6, 1), 1080, 1140)).toBe(false); // 18–19
    });

    it('collects out-of-availability occurrences', () => {
      const lateSlots: ScheduleSlot[] = [
        {weekday: Weekday.MONDAY, start_time: '18:00', end_time: '19:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '10:00', end_time: '11:00'},
      ];
      const occ = service.buildOccurrences(lateSlots, new Date(2026, 6, 1));
      const failures = service.findAvailabilityFailures(tutor(), occ);
      expect(failures.length).toBe(4); // the 4 Mondays at 18:00
      expect(failures.every(f => f.slot.start_time === '18:00')).toBe(true);
    });
  });

  describe('buildSessions', () => {
    it('builds pending tutoring sessions tagged with the series id', () => {
      const occ = service.buildOccurrences(slots, new Date(2026, 6, 1));
      const built = service.buildSessions(
        student(), tutor(), occ, new Map([['t-1', 'series-x']]), new Map(), 'hi');
      expect(built.length).toBe(9);
      const first = built[0];
      expect(first.type).toBe(SessionType.TUTORING);
      expect(first.status).toBe(SessionStatus.PENDING);
      expect(first.student_id).toBe('s-1');
      expect(first.tutor_id).toBe('t-1');
      expect(first.tutor_name).toBe('Tess');
      expect(first.series_id).toBe('series-x');
      expect(first.notes).toBe('hi');
      // 10:00-11:00 ET in July (EDT) = 14:00-15:00Z, independent of host TZ.
      expect(first.start_datetime!.endsWith('T14:00:00.000Z')).toBe(true);
      expect(first.end_datetime!.endsWith('T15:00:00.000Z')).toBe(true);
    });
  });

  describe('buildSessions with per-slot tutors', () => {
    const mixedSlots: ScheduleSlot[] = [
      {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
      {weekday: Weekday.WEDNESDAY, start_time: '16:00', end_time: '16:45', tutor_id: 't-2'},
    ];
    const maria = tutor({id: 't-2', first_name: 'Maria'});

    it('assigns each occurrence its effective tutor, name, and series', () => {
      const occ = service.buildOccurrences(mixedSlots, new Date(2026, 6, 1));
      const built = service.buildSessions(
        student(), tutor(), occ,
        new Map([['t-1', 'series-a'], ['t-2', 'series-b']]),
        new Map([['t-2', maria]]),
      );
      const mondays = built.filter(s => s.tutor_id === 't-1');
      const wednesdays = built.filter(s => s.tutor_id === 't-2');
      expect(mondays).toHaveLength(4);
      expect(wednesdays).toHaveLength(5);
      expect(mondays[0].tutor_name).toBe('Tess');
      expect(mondays[0].series_id).toBe('series-a');
      expect(wednesdays[0].tutor_name).toBe('Maria');
      expect(wednesdays[0].series_id).toBe('series-b');
    });

    it('an unresolvable slot tutor still generates, with a blank name', () => {
      const occ = service.buildOccurrences(
        [{weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00', tutor_id: 't-ghost'}],
        new Date(2026, 6, 1));
      const built = service.buildSessions(
        student(), tutor(), occ, new Map([['t-ghost', 'series-g']]), new Map());
      expect(built[0].tutor_id).toBe('t-ghost');
      expect(built[0].tutor_name).toBe('');
      expect(built[0].series_id).toBe('series-g');
    });
  });

  describe('createSchedule', () => {
    it('creates the month of sessions and persists the template, resolving the student', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      let result: Student | undefined;
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true).subscribe(s => (result = s));

      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      expect(created.length).toBe(9);
      const seriesId = created[0].series_id;
      expect(created.every(s => s.series_id === seriesId)).toBe(true);

      const saved = studentService.updateStudent.mock.calls.at(-1)![0] as Student;
      expect(saved.schedule).toHaveLength(2);
      expect(saved.assigned_tutor_id).toBe('t-1');
      expect(saved.package_start_date).toContain('2026-07-01');
      expect(saved.auto_renew).toBe(true);
      expect(result).toBe(saved);
    });

    it('moves the start date up to the first generated lesson (billing starts with the first lesson)', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      // Thursday July 2 picked; Mon/Wed slots → first lesson Monday July 6.
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 2), true).subscribe();
      const saved = studentService.updateStudent.mock.calls.at(-1)![0] as Student;
      expect(saved.package_start_date).toContain('2026-07-06');
    });

    it('keeps a start that is itself a lesson day, and one with nothing generated in its month', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true).subscribe();
      expect((studentService.updateStudent.mock.calls.at(-1)![0] as Student).package_start_date).toContain('2026-07-01');
      // Friday July 31: no Mon/Wed left in July — the fill adds August later.
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 31), true).subscribe();
      expect((studentService.updateStudent.mock.calls.at(-1)![0] as Student).package_start_date).toContain('2026-07-31');
    });

    it('firstLessonDate prefers an earlier first-week one-off and ignores dates before the start', () => {
      const occurrences = service.buildOccurrences(slots, new Date(2026, 6, 2));
      const first = service.firstLessonDate(new Date(2026, 6, 2), occurrences, [
        {date: '2026-07-04', start_time: '11:00', end_time: '11:45'},
        {date: '2026-06-30', start_time: '11:00', end_time: '11:45'},
        {date: 'bad', start_time: '11:00', end_time: '11:45'},
      ]);
      expect(first.getDate()).toBe(4);
      expect(service.firstLessonDate(new Date(2026, 6, 2, 15, 30), [], []).getTime())
        .toBe(new Date(2026, 6, 2).getTime());
    });

    it('adds the first-week one-off sessions outside any series and stores them', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      const firstWeek = [
        {date: '2026-07-04', start_time: '11:00', end_time: '11:45'},
        {date: '2026-07-05', start_time: '09:00', end_time: '09:30', tutor_id: 't-2'},
        {date: '2026-07-06', start_time: '09:00', end_time: '09:30', tutor_id: 't-x'},
      ];
      const byId = new Map([['t-2', tutor({id: 't-2', first_name: 'Theo'})]]);
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true, byId, firstWeek).subscribe();

      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      expect(created).toHaveLength(12); // 9 regular + 3 one-offs
      const oneOffs = created.slice(9);
      expect(oneOffs.every(s => s.series_id === undefined)).toBe(true);
      expect(created.slice(0, 9).every(s => !!s.series_id)).toBe(true);
      expect(oneOffs[0]).toEqual(expect.objectContaining({
        type: SessionType.TUTORING,
        status: SessionStatus.PENDING,
        notes: '',
        student_id: student().id,
        tutor_id: 't-1',
        tutor_name: tutor().first_name,
        // 11:00 Eastern in July (EDT, UTC-4).
        start_datetime: '2026-07-04T15:00:00.000Z',
        end_datetime: '2026-07-04T15:45:00.000Z',
      }));
      expect(oneOffs.map(s => [s.tutor_id, s.tutor_name])).toEqual([
        ['t-1', tutor().first_name], ['t-2', 'Theo'], ['t-x', ''],
      ]);
      const saved = studentService.updateStudent.mock.calls.at(-1)![0] as Student;
      expect(saved.first_week_sessions).toEqual(firstWeek);
    });

    it('a new schedule without one-offs clears any stored ones', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      service.createSchedule(
        student({first_week_sessions: [{date: '2026-01-02', start_time: '09:00', end_time: '09:30'}]}),
        tutor(), slots, new Date(2026, 6, 1), true,
      ).subscribe();
      expect((sessionsService.createSessions.mock.calls.at(-1)![0] as Session[])).toHaveLength(9);
      expect((studentService.updateStudent.mock.calls.at(-1)![0] as Student).first_week_sessions).toEqual([]);
    });

    it('creates only the one-offs when the start month has no regular session left', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      // Fri Jul 31 2026: no Monday or Wednesday remains in July.
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 31), true, new Map(), [
        {date: '2026-08-01', start_time: '11:00', end_time: '11:45'},
      ]).subscribe();
      expect((sessionsService.createSessions.mock.calls.at(-1)![0] as Session[])).toHaveLength(1);
    });

    it('mints one series per distinct effective tutor', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      const mixed: ScheduleSlot[] = [
        {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '16:00', end_time: '16:45', tutor_id: 't-2'},
      ];
      service.createSchedule(
        student(), tutor(), mixed, new Date(2026, 6, 1), true,
        new Map([['t-2', tutor({id: 't-2', first_name: 'Maria'})]]),
      ).subscribe();
      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      const seriesByTutor = new Map(created.map(s => [s.tutor_id, s.series_id]));
      expect(seriesByTutor.size).toBe(2);
      expect(seriesByTutor.get('t-1')).not.toBe(seriesByTutor.get('t-2'));
      // Stable within each tutor's occurrences.
      expect(new Set(created.filter(s => s.tutor_id === 't-2').map(s => s.series_id)).size).toBe(1);
    });

    it('asks the service to fill the months after the start month, slot by slot (auto-renew on)', () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 5, 20, 9, 0, 0));
      try {
        sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
        studentService.updateStudent.mockReturnValue(of({} as Student));
        let done = false;
        service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true).subscribe(() => (done = true));
        // July is generated by the app; the service rebuilds from Aug 1.
        expect(sessionsService.fillHorizon).toHaveBeenCalledWith('s-1', '2026-08-01');
        expect(sessionsService.fillHorizon.mock.invocationCallOrder[0])
          .toBeGreaterThan(studentService.updateStudent.mock.invocationCallOrder[0]);
        expect(done).toBe(true);
      } finally {
        jest.useRealTimers();
      }
    });

    it('a start in a past month fills from the month after THIS one', () => {
      jest.useFakeTimers().setSystemTime(new Date(2026, 8, 10, 9, 0, 0));
      try {
        sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
        studentService.updateStudent.mockReturnValue(of({} as Student));
        service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true).subscribe();
        expect(sessionsService.fillHorizon).toHaveBeenCalledWith('s-1', '2026-10-01');
      } finally {
        jest.useRealTimers();
      }
    });

    it('does not fill ahead when auto-renew is off', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), false).subscribe();
      expect(sessionsService.fillHorizon).not.toHaveBeenCalled();
    });

    it('a failed fill still resolves the saved student', () => {
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      sessionsService.fillHorizon.mockReturnValue(throwError(() => new Error('x')));
      let result: Student | undefined;
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true).subscribe(s => (result = s));
      expect(result?.auto_renew).toBe(true);
    });

    it('skips session creation when the month has no occurrences left', () => {
      studentService.updateStudent.mockReturnValue(of({} as Student));
      // July 31 2026 is a Friday — no Mon/Wed remain.
      service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 31), false).subscribe();
      expect(sessionsService.createSessions).not.toHaveBeenCalled();
      expect(studentService.updateStudent).toHaveBeenCalled();
    });
  });

  describe('updateSchedule / deleteSchedule (clock pinned to 2026-07-01)', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(2026, 6, 1, 9, 0, 0)));
    afterEach(() => jest.useRealTimers());

    const existing = (): Session[] => [
      {id: 'past', type: SessionType.TUTORING, status: SessionStatus.PENDING, tutor_id: 't-1',
        series_id: 'old-series', start_datetime: new Date(2026, 5, 15, 10, 0).toISOString()} as Session,
      {id: 'future', type: SessionType.TUTORING, status: SessionStatus.PENDING, tutor_id: 't-1',
        series_id: 'old-series', start_datetime: new Date(2026, 6, 8, 10, 0).toISOString()} as Session,
    ];

    it('deletes future-pending sessions, regenerates with the existing series id, and saves', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of(existing()));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));

      let result: Student | undefined;
      service.updateSchedule(student(), tutor(), slots, false).subscribe(s => (result = s));

      // Only the future session is deleted; the past one is kept.
      expect(sessionsService.deleteSession).toHaveBeenCalledTimes(1);
      expect(sessionsService.deleteSession).toHaveBeenCalledWith('future');
      // Regenerated sessions reuse the existing series id.
      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      expect(created.every(s => s.series_id === 'old-series')).toBe(true);
      const saved = studentService.updateStudent.mock.calls.at(-1)![0] as Student;
      expect(saved.schedule).toHaveLength(2);
      expect(saved.auto_renew).toBe(false);
      expect(result).toBe(saved);
    });

    it('fills ahead after an edit with auto-renew on, and not when it is turned off', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of(existing()));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      service.updateSchedule(student(), tutor(), slots, true).subscribe();
      // The rest of July is the app's; the service rebuilds slot by slot
      // from Aug 1, so a month that still holds a cancelled lesson is not
      // skipped whole (client 2026-11-25).
      expect(sessionsService.fillHorizon).toHaveBeenCalledWith('s-1', '2026-08-01');
      jest.clearAllMocks();
      sessionsService.getSessionsByStudent.mockReturnValue(of(existing()));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      service.updateSchedule(student(), tutor(), slots, false).subscribe();
      expect(sessionsService.fillHorizon).not.toHaveBeenCalled();
    });

    it('does not book again the time of a lesson that was cancelled', () => {
      // Mon Jul 6 10:00 was cancelled: the edit keeps Mon/Wed 10:00, so every
      // other remaining slot is generated and that one stays cancelled.
      const cancelled = {
        id: 'off', type: SessionType.TUTORING, status: SessionStatus.CANCELLED, tutor_id: 't-1',
        series_id: 'old-series', start_datetime: service.atTime(new Date(2026, 6, 6), '10:00').toISOString(),
      } as Session;
      const cancelledMakeup = {
        id: 'mu', type: SessionType.MAKE_UP, status: SessionStatus.CANCELLED, tutor_id: 't-1',
        start_datetime: service.atTime(new Date(2026, 6, 8), '10:00').toISOString(),
      } as Session;
      sessionsService.getSessionsByStudent.mockReturnValue(of([...existing(), cancelled, cancelledMakeup]));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));

      service.updateSchedule(student(), tutor(), slots, false).subscribe();

      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      const starts = created.map(s => s.start_datetime);
      expect(starts).not.toContain(cancelled.start_datetime);
      // A cancelled MAKE-UP at a slot's time does not hold the slot.
      expect(starts).toContain(cancelledMakeup.start_datetime);
      // The cancelled lesson itself is never deleted.
      expect(sessionsService.deleteSession).not.toHaveBeenCalledWith('off');
      expect(created.length).toBeGreaterThan(0);
    });

    it('mints a new series id when no future-pending sessions exist', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([existing()[0]])); // past only
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));

      service.updateSchedule(student(), tutor(), slots, true).subscribe();
      expect(sessionsService.deleteSession).not.toHaveBeenCalled();
      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      expect(created[0].series_id).not.toBe('old-series');
    });

    it("reuses each tutor's soonest series and mints for a new tutor", () => {
      const mixedExisting: Session[] = [
        ...existing(),
        {id: 'future-b', type: SessionType.TUTORING, status: SessionStatus.PENDING, tutor_id: 't-2',
          series_id: 'old-series-b', start_datetime: new Date(2026, 6, 9, 16, 0).toISOString()} as Session,
      ];
      sessionsService.getSessionsByStudent.mockReturnValue(of(mixedExisting));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      sessionsService.createSessions.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));

      const newSlots: ScheduleSlot[] = [
        {weekday: Weekday.MONDAY, start_time: '10:00', end_time: '11:00'},
        {weekday: Weekday.WEDNESDAY, start_time: '16:00', end_time: '16:45', tutor_id: 't-2'},
        {weekday: Weekday.FRIDAY, start_time: '09:00', end_time: '09:30', tutor_id: 't-3'},
      ];
      service.updateSchedule(
        student(), tutor(), newSlots, true,
        new Map([['t-2', tutor({id: 't-2', first_name: 'Maria'})]]),
      ).subscribe();

      // BOTH tutors' future-pending sessions were deleted (series-agnostic).
      expect(sessionsService.deleteSession).toHaveBeenCalledWith('future');
      expect(sessionsService.deleteSession).toHaveBeenCalledWith('future-b');
      const created = sessionsService.createSessions.mock.calls.at(-1)![0] as Session[];
      const bySeries = new Map(created.map(s => [s.tutor_id, s.series_id]));
      expect(bySeries.get('t-1')).toBe('old-series');
      expect(bySeries.get('t-2')).toBe('old-series-b');
      expect(bySeries.get('t-3')).toBeDefined();
      expect(bySeries.get('t-3')).not.toBe('old-series');
      expect(bySeries.get('t-3')).not.toBe('old-series-b');
    });

    it('deleteSchedule removes future-pending sessions and clears the template', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of(existing()));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      studentService.updateStudent.mockReturnValue(of({} as Student));

      let result: Student | undefined;
      service.deleteSchedule(student({schedule: slots, auto_renew: true})).subscribe(s => (result = s));

      expect(sessionsService.deleteSession).toHaveBeenCalledTimes(1);
      expect(sessionsService.deleteSession).toHaveBeenCalledWith('future');
      const saved = studentService.updateStudent.mock.calls.at(-1)![0] as Student;
      expect(saved.schedule).toEqual([]); // empty array signals the backend to drop it
      expect(saved.auto_renew).toBe(false);
      expect(result!.schedule).toEqual([]);
    });

    it('deleteSchedule still clears the template when there are no sessions to remove', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([]));
      studentService.updateStudent.mockReturnValue(of({} as Student));
      service.deleteSchedule(student({schedule: slots})).subscribe();
      expect(sessionsService.deleteSession).not.toHaveBeenCalled();
      expect(studentService.updateStudent).toHaveBeenCalled();
    });
  });

  it('propagates a session-creation error from createSchedule', () => {
    sessionsService.createSessions.mockReturnValue(throwError(() => new Error('x')));
    let errored = false;
    service.createSchedule(student(), tutor(), slots, new Date(2026, 6, 1), true)
      .subscribe({error: () => (errored = true)});
    expect(errored).toBe(true);
    expect(studentService.updateStudent).not.toHaveBeenCalled();
  });

  describe('futurePendingTutoring / deleteFuturePendingSessions (clock pinned to 2026-07-01)', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date(2026, 6, 1, 9, 0, 0)));
    afterEach(() => jest.useRealTimers());

    const mixed = (): Session[] => [
      {id: 'past', type: SessionType.TUTORING, status: SessionStatus.PENDING,
        start_datetime: new Date(2026, 5, 15, 10, 0).toISOString()} as Session,
      {id: 'jul', type: SessionType.TUTORING, status: SessionStatus.PENDING,
        start_datetime: new Date(2026, 6, 8, 10, 0).toISOString()} as Session,
      {id: 'aug-no-series', type: SessionType.TUTORING, status: SessionStatus.PENDING,
        start_datetime: new Date(2026, 7, 5, 10, 0).toISOString()} as Session,
      {id: 'sep', type: SessionType.TUTORING, status: SessionStatus.PENDING, series_id: 'x',
        start_datetime: new Date(2026, 8, 2, 10, 0).toISOString()} as Session,
      {id: 'done', type: SessionType.TUTORING, status: SessionStatus.COMPLETED,
        start_datetime: new Date(2026, 6, 9, 10, 0).toISOString()} as Session,
      {id: 'makeup', type: SessionType.MAKE_UP, status: SessionStatus.PENDING,
        start_datetime: new Date(2026, 6, 10, 10, 0).toISOString()} as Session,
      {id: 'group', type: SessionType.GROUP, status: SessionStatus.PENDING,
        start_datetime: new Date(2026, 6, 11, 10, 0).toISOString()} as Session,
      {id: 'undated', type: SessionType.TUTORING, status: SessionStatus.PENDING} as Session,
    ];

    it('returns future PENDING tutoring sessions only (series or not)', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of(mixed()));
      let ids: string[] = [];
      service.futurePendingTutoring('s-1').subscribe(list => (ids = list.map(s => s.id!)));
      expect(ids).toEqual(['jul', 'aug-no-series', 'sep']);
      expect(sessionsService.getSessionsByStudent).toHaveBeenCalledWith('s-1');
    });

    it('honours a window (from inclusive, to exclusive)', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of(mixed()));
      let ids: string[] = [];
      service
        .futurePendingTutoring('s-1', new Date(), {from: new Date(2026, 7, 1), to: new Date(2026, 8, 1)})
        .subscribe(list => (ids = list.map(s => s.id!)));
      expect(ids).toEqual(['aug-no-series']);
      service
        .futurePendingTutoring('s-1', new Date(), {from: new Date(2026, 7, 1)})
        .subscribe(list => (ids = list.map(s => s.id!)));
      expect(ids).toEqual(['aug-no-series', 'sep']);
    });

    it('deletes each future pending tutoring session and resolves with the count', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of(mixed()));
      sessionsService.deleteSession.mockReturnValue(of({message: 'ok'}));
      let count = -1;
      service.deleteFuturePendingSessions('s-1').subscribe(n => (count = n));
      expect(count).toBe(3);
      expect(sessionsService.deleteSession).toHaveBeenCalledTimes(3);
      expect(sessionsService.deleteSession).toHaveBeenCalledWith('sep');
    });

    it('resolves 0 without deleting when nothing is upcoming', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([mixed()[0]]));
      let count = -1;
      service.deleteFuturePendingSessions('s-1').subscribe(n => (count = n));
      expect(count).toBe(0);
      expect(sessionsService.deleteSession).not.toHaveBeenCalled();
    });

    it('fillAhead rebuilds from the first of next month by default, or from the given day', () => {
      service.fillAhead({...student(), auto_renew: true}).subscribe();
      expect(sessionsService.fillHorizon).toHaveBeenLastCalledWith('s-1', '2026-08-01');
      service.fillAhead({...student(), auto_renew: true}, new Date(2026, 8, 14)).subscribe();
      expect(sessionsService.fillHorizon).toHaveBeenLastCalledWith('s-1', '2026-09-14');
    });

    it('startOfNextMonth rolls over the year', () => {
      expect(service.startOfNextMonth(new Date(2026, 11, 31, 23, 0))).toEqual(new Date(2027, 0, 1));
      expect(service.startOfNextMonth(new Date(2026, 6, 1))).toEqual(new Date(2026, 7, 1));
    });

    it('fillAhead skips a student without auto-renew', () => {
      let done = false;
      service.fillAhead({...student(), auto_renew: false}).subscribe(() => (done = true));
      expect(done).toBe(true);
      expect(sessionsService.fillHorizon).not.toHaveBeenCalled();
    });

    it('fillAhead skips a student without an id', () => {
      let done = false;
      service.fillAhead({...student(), id: undefined, auto_renew: true}).subscribe(() => (done = true));
      expect(done).toBe(true);
      expect(sessionsService.fillHorizon).not.toHaveBeenCalled();
    });
  });

  describe('rebuildFrom', () => {
    it('asks the service to rebuild from the date', () => {
      let result: unknown;
      service.rebuildFrom('s-1', '2026-10-14').subscribe(r => (result = r));
      expect(sessionsService.fillHorizon).toHaveBeenCalledWith('s-1', '2026-10-14');
      expect(result).toEqual({sessionsCreated: 0});
    });

    it('surfaces a failure: the old sessions are already gone', () => {
      sessionsService.fillHorizon.mockReturnValue(throwError(() => new Error('boom')));
      let error: Error | undefined;
      service.rebuildFrom('s-1', '2026-10-14').subscribe({error: e => (error = e)});
      expect(error?.message).toBe('boom');
    });
  });
  describe('findScheduleClash (clock pinned to 2026-11-09)', () => {
    beforeEach(() => jest.useFakeTimers().setSystemTime(new Date('2026-11-09T14:00:00.000Z')));
    afterEach(() => jest.useRealTimers());

    // Monday 2026-11-16, 10:30 Eastern: inside the Monday 10:00-11:00 slot.
    const at = (over: Partial<Session>): Session =>
      ({
        type: SessionType.TUTORING,
        status: SessionStatus.PENDING,
        start_datetime: '2026-11-16T15:30:00.000Z',
        end_datetime: '2026-11-16T16:15:00.000Z',
        ...over,
      }) as Session;
    const otherStudent = at({id: 'other', tutor_id: 't-1', tutor_name: 'Tess', student_id: 's-9', student_name: 'Graham'});
    const ownSeries = at({id: 'own-series', tutor_id: 't-1', student_id: 's-1', series_id: 'ser'});
    const ownOneOff = at({id: 'own-one-off', tutor_id: 't-1', student_id: 's-1'});
    const window = {from: new Date('2026-11-09T14:00:00.000Z')};

    it("names a clash with the tutor's other student, reading each slot tutor from the window start", () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([]));
      sessionsService.getSessionsByTutor.mockReturnValue(of([otherStudent]));
      const perSlot: ScheduleSlot[] = [slots[0], {...slots[1], tutor_id: 't-2'}];
      let result: string | null | undefined;
      service.findScheduleClash(student(), tutor(), perSlot, [], window, 'none').subscribe(r => (result = r));
      expect(result).toBe('Tess already has a session with Graham on Mon, Nov 16, 10:30 AM.');
      expect(sessionsService.getSessionsByTutor).toHaveBeenCalledWith('t-1', {from: '2026-11-09T14:00:00.000Z'});
      expect(sessionsService.getSessionsByTutor).toHaveBeenCalledWith('t-2', {from: '2026-11-09T14:00:00.000Z'});
    });

    it("an edit ignores the student's own series sessions it replaces, but not a one-off", () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([ownSeries]));
      sessionsService.getSessionsByTutor.mockReturnValue(of([ownSeries]));
      let result: string | null | undefined;
      service.findScheduleClash(student(), tutor(), slots, [], window, 'series').subscribe(r => (result = r));
      expect(result).toBeNull();

      sessionsService.getSessionsByStudent.mockReturnValue(of([ownSeries, ownOneOff]));
      service.findScheduleClash(student(), tutor(), slots, [], window, 'series').subscribe(r => (result = r));
      expect(result).toContain('already has a session');
    });

    it("a pending change ignores the student's tutoring sessions in its window", () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([ownSeries, ownOneOff]));
      sessionsService.getSessionsByTutor.mockReturnValue(of([]));
      let result: string | null | undefined;
      service.findScheduleClash(student(), tutor(), slots, [], window, 'tutoring').subscribe(r => (result = r));
      expect(result).toBeNull();
    });

    it('checks the start-week one-offs, including their own tutor', () => {
      sessionsService.getSessionsByStudent.mockReturnValue(of([]));
      sessionsService.getSessionsByTutor.mockImplementation((id: string) =>
        of(id === 't-3' ? [at({id: 'x', tutor_id: 't-3', start_datetime: '2026-11-11T20:00:00.000Z',
          end_datetime: '2026-11-11T21:00:00.000Z'})] : []));
      const firstWeek = [{date: '2026-11-11', start_time: '15:30', end_time: '16:30', tutor_id: 't-3'}];
      let result: string | null | undefined;
      service.findScheduleClash(student(), tutor(), [], firstWeek, window, 'none').subscribe(r => (result = r));
      expect(result).toContain('Wed, Nov 11, 3:00 PM');
    });

    it('a student not saved yet reads only the tutors', () => {
      sessionsService.getSessionsByTutor.mockReturnValue(of([]));
      let result: string | null | undefined;
      service.findScheduleClash(student({id: undefined}), tutor({id: undefined}), slots, [], window, 'none')
        .subscribe(r => (result = r));
      expect(result).toBeNull();
      expect(sessionsService.getSessionsByStudent).not.toHaveBeenCalled();
      expect(sessionsService.getSessionsByTutor).not.toHaveBeenCalled();
    });
  });
});
