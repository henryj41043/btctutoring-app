import {inject, Injectable} from '@angular/core';
import {catchError, forkJoin, map, Observable, of, switchMap} from 'rxjs';
import {SessionsService} from './sessions.service';
import {StudentService} from './student.service';
import {FirstWeekSession, Student} from '../models/student.model';
import {Session} from '../models/session.model';
import {Contact} from '../models/contact.model';
import {ScheduleSlot} from '../utils/proration';
import {easternSlotToUtc} from '../utils/eastern-time';
import {Weekday, WEEKDAY_BY_JS_DAY, WEEKDAY_LABELS} from '../enums/weekday.enum';
import {SessionStatus} from '../enums/session-status.enum';
import {SessionType} from '../enums/session-type.enum';
import {PackageDef, PackageCatalog, resolvePackageDef} from '../utils/package-config';
import {studentDisplayName} from '../utils/student-name';
import {effectiveSlotTutorId, groupSlotsByEffectiveTutor} from '../utils/slot-tutor';
import {ClashSlot, clashSummary, scheduleClashes} from '../utils/schedule-clashes';
import {localDateKey} from '../utils/parent-status-cascade';

/** One generated occurrence of a weekly slot on a concrete calendar date. */
export interface ScheduleOccurrence {
  date: Date;
  slot: ScheduleSlot;
}

/**
 * Owns all monthly-schedule logic: occurrence generation, tutor-availability
 * checks, session building, and the create/edit/delete orchestration that the
 * Manage Schedule dialog drives. Kept UI-free — availability *failures* are
 * returned for the caller to surface (warn/override), the service never decides
 * UX. Extracted out of `session-dialog` so it can be shared and unit-tested.
 */
@Injectable({providedIn: 'root'})
export class ScheduleService {
  private sessionsService: SessionsService = inject(SessionsService);
  private studentService: StudentService = inject(StudentService);

  // ── pure time helpers ──────────────────────────────────────────────────────
  timeStringToMinutes(time: string): number {
    const [h, m] = (time ?? '').split(':').map(Number);
    return (h || 0) * 60 + (m || 0);
  }

  /** Adds minutes to a 'HH:mm' string, returning a 'HH:mm' string. */
  addMinutesToTime(time: string, minutes: number): string {
    const total = this.timeStringToMinutes(time) + minutes;
    const h = Math.floor(total / 60) % 24;
    const m = total % 60;
    return `${h.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
  }

  /** The instant at which `date`'s calendar day reads `time` on an EASTERN wall
   *  clock. Slot times are Eastern by definition; pinning the zone keeps the
   *  generated instants identical to the backend cron's regardless of the
   *  admin's machine timezone (mirrors the service-side eastern-time util). */
  atTime(date: Date, time: string): Date {
    return easternSlotToUtc(date.getFullYear(), date.getMonth(), date.getDate(), time);
  }

  /** A human '10:00 AM' label for a 'HH:mm' string. */
  formatTime12(time: string): string {
    const total = this.timeStringToMinutes(time);
    const h24 = Math.floor(total / 60);
    const m = total % 60;
    const period = h24 < 12 ? 'AM' : 'PM';
    const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
    return `${h12}:${m.toString().padStart(2, '0')} ${period}`;
  }

  // ── package + slots ─────────────────────────────────────────────────────────
  /** The resolved package definition for a student (null if CUSTOM is unconfigured). */
  resolveDef(student: Student, catalog: PackageCatalog): PackageDef | null {
    return resolvePackageDef(student.package, catalog, {
      monthlyCost: student.custom_monthly_cost,
      sessionsPerWeek: student.custom_sessions_per_week,
      sessionLengthMin: student.custom_session_length_min,
    });
  }

  /**
   * A read-only summary of a schedule, e.g. ['Mon 10:00 AM', 'Wed 4:00 PM (Maria)'].
   * A slot overriding the primary tutor gets the tutor's first name appended
   * when the caller supplies a resolver (suffix omitted while unresolvable).
   */
  scheduleSummary(
    schedule: ScheduleSlot[] | undefined,
    primaryTutorId?: string,
    tutorNameById?: (id: string) => string | undefined,
  ): string[] {
    return (schedule ?? []).map(slot => {
      const base = `${WEEKDAY_LABELS[slot.weekday]} ${this.formatTime12(slot.start_time)}`;
      if (slot.tutor_id && slot.tutor_id !== primaryTutorId) {
        const name = tutorNameById?.(slot.tutor_id);
        if (name) {
          return `${base} (${name})`;
        }
      }
      return base;
    });
  }

  // ── occurrence generation ───────────────────────────────────────────────────
  /** Every date from `start` (inclusive) through the end of start's month that lands on `weekday`. */
  generateMonthOccurrences(start: Date, weekday: Weekday): Date[] {
    const result: Date[] = [];
    const cursor = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const endOfMonth = new Date(start.getFullYear(), start.getMonth() + 1, 0);
    while (cursor <= endOfMonth) {
      if (WEEKDAY_BY_JS_DAY[cursor.getDay()] === weekday) {
        result.push(new Date(cursor));
      }
      cursor.setDate(cursor.getDate() + 1);
    }
    return result;
  }

  /** All occurrences for every slot from `start` through the end of start's month. */
  buildOccurrences(slots: ScheduleSlot[], start: Date): ScheduleOccurrence[] {
    const occurrences: ScheduleOccurrence[] = [];
    for (const slot of slots) {
      for (const date of this.generateMonthOccurrences(start, slot.weekday)) {
        occurrences.push({date, slot});
      }
    }
    return occurrences;
  }

  // ── availability ────────────────────────────────────────────────────────────
  /** True if the tutor has no availability set (skip) or the range fits within a block. */
  isDateTimeWithinAvailability(
    tutor: Contact | undefined,
    date: Date,
    startMin: number,
    endMin: number,
  ): boolean {
    if (!tutor || !tutor.availability || tutor.availability.length === 0) return true;
    const weekday = WEEKDAY_BY_JS_DAY[date.getDay()];
    return tutor.availability.some(
      block =>
        block.days.includes(weekday) &&
        this.timeStringToMinutes(block.start_time) <= startMin &&
        this.timeStringToMinutes(block.end_time) >= endMin,
    );
  }

  /** The occurrences that fall outside the tutor's availability (empty when all fit). */
  findAvailabilityFailures(
    tutor: Contact | undefined,
    occurrences: ScheduleOccurrence[],
  ): ScheduleOccurrence[] {
    return occurrences.filter(
      o =>
        !this.isDateTimeWithinAvailability(
          tutor,
          o.date,
          this.timeStringToMinutes(o.slot.start_time),
          this.timeStringToMinutes(o.slot.end_time),
        ),
    );
  }

  // ── session building ────────────────────────────────────────────────────────
  /**
   * Builds the PENDING tutoring sessions for a set of occurrences. Each
   * occurrence belongs to its slot's EFFECTIVE tutor (per-slot override or the
   * primary) and carries that tutor's series id from `seriesIdByTutor` —
   * series-scoped edits must never touch another tutor's sessions.
   */
  buildSessions(
    student: Student,
    tutor: Contact,
    occurrences: ScheduleOccurrence[],
    seriesIdByTutor: Map<string, string>,
    tutorsById: Map<string, Contact> = new Map(),
    notes: string = '',
  ): Session[] {
    return occurrences.map(({date, slot}) => {
      const effTutorId = effectiveSlotTutorId(slot, {...student, assigned_tutor_id: tutor.id}) ?? tutor.id;
      const effTutor = effTutorId === tutor.id ? tutor : tutorsById.get(effTutorId!);
      const s = new Session();
      s.type = SessionType.TUTORING;
      s.tutor_id = effTutorId;
      s.tutor_name = effTutor?.first_name ?? '';
      s.student_id = student.id;
      s.student_name = studentDisplayName(student);
      s.start_datetime = this.atTime(date, slot.start_time).toISOString();
      s.end_datetime = this.atTime(date, slot.end_time).toISOString();
      s.status = SessionStatus.PENDING;
      s.notes = notes;
      s.series_id = seriesIdByTutor.get(effTutorId ?? '');
      return s;
    });
  }

  /**
   * The start week's one-off sessions as PENDING tutoring sessions. They
   * belong to NO series, so a later "this and future" edit of the weekly
   * schedule never touches them.
   */
  buildFirstWeekSessions(
    student: Student,
    tutor: Contact,
    firstWeek: FirstWeekSession[],
    tutorsById: Map<string, Contact> = new Map(),
  ): Session[] {
    return firstWeek.map(oneOff => {
      const [year, month, day] = oneOff.date.split('-').map(Number);
      const date = new Date(year, month - 1, day);
      const tutorId = oneOff.tutor_id ?? tutor.id;
      const effTutor = tutorId === tutor.id ? tutor : tutorsById.get(tutorId!);
      const s = new Session();
      s.type = SessionType.TUTORING;
      s.tutor_id = tutorId;
      s.tutor_name = effTutor?.first_name ?? '';
      s.student_id = student.id;
      s.student_name = studentDisplayName(student);
      s.start_datetime = this.atTime(date, oneOff.start_time).toISOString();
      s.end_datetime = this.atTime(date, oneOff.end_time).toISOString();
      s.status = SessionStatus.PENDING;
      s.notes = '';
      return s;
    });
  }

  /** A time window over session start instants: `from` inclusive, `to` exclusive. */
  private inWindow(session: Session, window?: {from: Date; to?: Date}): boolean {
    if (!window) return true;
    const start = new Date(session.start_datetime!);
    return start >= window.from && (!window.to || start < window.to);
  }

  /**
   * A student's future (after now) PENDING tutoring sessions — series or not —
   * optionally limited to a window. Make-ups, trials and group sessions are
   * never included.
   */
  futurePendingTutoring(
    studentId: string,
    now: Date = new Date(),
    window?: {from: Date; to?: Date},
  ): Observable<Session[]> {
    return this.sessionsService.getSessionsByStudent(studentId).pipe(
      map(sessions => sessions.filter(s => this.isFuturePendingTutoring(s, now, window))),
    );
  }

  private isFuturePendingTutoring(s: Session, now: Date, window?: {from: Date; to?: Date}): boolean {
    return (
      s.type === SessionType.TUTORING &&
      s.status === SessionStatus.PENDING &&
      !!s.start_datetime &&
      new Date(s.start_datetime) > now &&
      this.inWindow(s, window)
    );
  }

  /**
   * The clash summary for a schedule about to be saved, or null when it fits
   * (see utils/schedule-clashes). Reads the student's sessions and each slot
   * tutor's sessions from `window.from`. `replaces` names the student's own
   * sessions the save deletes first: 'series' for a live-schedule edit,
   * 'tutoring' for a pending change's window, 'none' for a new schedule.
   */
  findScheduleClash(
    student: Student,
    tutor: Contact,
    slots: ScheduleSlot[],
    firstWeek: FirstWeekSession[],
    window: {from: Date; to?: Date},
    replaces: 'none' | 'series' | 'tutoring',
    tutorsById: Map<string, Contact> = new Map(),
  ): Observable<string | null> {
    const withTutor = {...student, assigned_tutor_id: tutor.id};
    const clashSlots: ClashSlot[] = slots.map(slot => ({
      ...slot,
      tutor_id: effectiveSlotTutorId(slot, withTutor) ?? tutor.id ?? '',
    }));
    const oneOffs = this.buildFirstWeekSessions(student, tutor, firstWeek, tutorsById);
    const tutorIds = [...new Set([...clashSlots.map(s => s.tutor_id), ...oneOffs.map(s => s.tutor_id ?? '')])]
      .filter(id => !!id);
    const range = {from: window.from.toISOString()};
    const own$: Observable<Session[]> = student.id
      ? this.sessionsService.getSessionsByStudent(student.id)
      : of([]);
    return forkJoin([own$, ...tutorIds.map(id => this.sessionsService.getSessionsByTutor(id, range))]).pipe(
      map(([own, ...perTutor]) => {
        const now = new Date();
        const replaced =
          replaces === 'series'
            ? this.futurePendingSeries(own, now)
            : replaces === 'tutoring'
              ? own.filter(s => this.isFuturePendingTutoring(s, now, window))
              : [];
        const messages = scheduleClashes(clashSlots, oneOffs, [...own, ...perTutor.flat()], {
          studentId: student.id ?? '',
          from: window.from,
          to: window.to,
          ignoreIds: new Set(replaced.map(s => s.id ?? '').filter(id => !!id)),
        });
        return messages.length ? clashSummary(messages) : null;
      }),
    );
  }

  /**
   * Deletes a student's future PENDING tutoring sessions (see
   * futurePendingTutoring) and resolves with the count removed. Deleting banks
   * no make-up minutes — callers warn the admin to cancel first when the
   * minutes should be kept.
   */
  deleteFuturePendingSessions(
    studentId: string,
    now: Date = new Date(),
    window?: {from: Date; to?: Date},
  ): Observable<number> {
    return this.futurePendingTutoring(studentId, now, window).pipe(
      switchMap(targets =>
        targets.length
          ? forkJoin(targets.map(s => this.sessionsService.deleteSession(s.id!))).pipe(map(() => targets.length))
          : of(0),
      ),
    );
  }

  /**
   * After a schedule save: have the service put this student's sessions on
   * the calendar through the next three months, from `from` on. It fills
   * slot by slot (the service's rebuild mode): a month that still holds a
   * session the save did not remove — a cancelled lesson, a held one — gets
   * its other slots back, where a month-by-month fill skipped it whole
   * (client 2026-11-25: December stayed empty after a times change).
   *
   * `from` defaults to the first of next month: the rest of THIS month is
   * generated by the app itself on a schedule save. Best effort — a failure
   * here never fails the save. Nothing is generated ahead when auto-renew
   * is off.
   */
  fillAhead(student: Student, from: Date = this.startOfNextMonth(new Date())): Observable<unknown> {
    if (!student.auto_renew || !student.id) {
      return of(null);
    }
    return this.sessionsService.fillHorizon(student.id, localDateKey(from)).pipe(catchError(() => of(null)));
  }

  /** The first day of the month after `date`'s. */
  startOfNextMonth(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth() + 1, 1);
  }

  /**
   * Rebuilds a student's tutoring sessions from a date ('YYYY-MM-DD') on the
   * schedule that now applies. Unlike fillAhead a failure is NOT swallowed:
   * the old sessions were just removed, so the caller must offer a retry.
   */
  rebuildFrom(studentId: string, from: string): Observable<unknown> {
    return this.sessionsService.fillHorizon(studentId, from);
  }

  /** The start instants (ms) of a student's CANCELLED tutoring sessions. */
  private cancelledTutoringStarts(sessions: Session[]): Set<number> {
    return new Set(
      sessions
        .filter(s =>
          s.type === SessionType.TUTORING &&
          s.status === SessionStatus.CANCELLED &&
          !!s.start_datetime)
        .map(s => new Date(s.start_datetime!).getTime()),
    );
  }

  /** A student's future (after now) PENDING tutoring sessions that belong to a series. */
  private futurePendingSeries(sessions: Session[], now: Date): Session[] {
    return sessions.filter(
      s =>
        s.type === SessionType.TUTORING &&
        s.status === SessionStatus.PENDING &&
        !!s.series_id &&
        !!s.start_datetime &&
        new Date(s.start_datetime) > now,
    );
  }

  /**
   * The soonest future-pending series id PER TUTOR — the reuse candidates for
   * regeneration. On legacy single-tutor data this reuses the exact id the old
   * single-series logic chose.
   */
  private activeSeriesIdByTutor(futurePending: Session[]): Map<string, string> {
    const sorted = [...futurePending].sort(
      (a, b) => new Date(a.start_datetime!).getTime() - new Date(b.start_datetime!).getTime(),
    );
    const byTutor = new Map<string, string>();
    for (const session of sorted) {
      if (session.tutor_id && session.series_id && !byTutor.has(session.tutor_id)) {
        byTutor.set(session.tutor_id, session.series_id);
      }
    }
    return byTutor;
  }

  /** One series id per effective tutor: reuse when recoverable, else mint. */
  private seriesIdsFor(
    slots: ScheduleSlot[],
    student: Student,
    reusable: Map<string, string> = new Map(),
  ): Map<string, string> {
    const ids = new Map<string, string>();
    for (const tutorId of groupSlotsByEffectiveTutor(slots, student).keys()) {
      ids.set(tutorId, reusable.get(tutorId) ?? crypto.randomUUID());
    }
    return ids;
  }

  private dateOnlyIso(date: Date): string {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate()).toISOString();
  }

  // ── orchestration ───────────────────────────────────────────────────────────
  /**
   * Creates a brand-new schedule: generates this month's sessions from `startDate`
   * and persists the template (schedule + package_start_date + auto_renew) on the
   * student, then asks the service to fill the next three months (auto-renew
   * only). Resolves with the updated student.
   */
  createSchedule(
    student: Student,
    tutor: Contact,
    slots: ScheduleSlot[],
    startDate: Date,
    autoRenew: boolean,
    tutorsById: Map<string, Contact> = new Map(),
    firstWeek: FirstWeekSession[] = [],
  ): Observable<Student> {
    const now = new Date();
    const withPrimary: Student = {...student, assigned_tutor_id: tutor.id};
    const seriesIds = this.seriesIdsFor(slots, withPrimary);
    const occurrences = this.buildOccurrences(slots, startDate);
    const sessions = [
      ...this.buildSessions(student, tutor, occurrences, seriesIds, tutorsById),
      ...this.buildFirstWeekSessions(student, tutor, firstWeek, tutorsById),
    ];
    const updated: Student = {
      ...student,
      assigned_tutor_id: tutor.id,
      schedule: slots,
      // Billing counts schedule slots from the start date, so the start is
      // the first lesson, not the day the schedule was set up: a start
      // picked before the first generated session is moved up to it.
      package_start_date: this.dateOnlyIso(this.firstLessonDate(startDate, occurrences, firstWeek)),
      auto_renew: autoRenew,
      // A new schedule starts a new start week: stored one-offs are replaced
      // ([] clears them on the service).
      first_week_sessions: firstWeek,
    };
    const create$: Observable<unknown> = sessions.length
      ? this.sessionsService.createSessions(sessions)
      : of(null);
    return create$.pipe(
      switchMap(() => this.studentService.updateStudent(updated)),
      // The start month was generated above; a start in a past month still
      // leaves this month to the app.
      switchMap(() => this.fillAhead(updated, this.startOfNextMonth(startDate > now ? startDate : now))),
      map(() => updated),
    );
  }

  /**
   * The first lesson a new schedule produces: the earliest generated
   * occurrence or first-week one-off on or after the picked start. The picked
   * start itself when nothing is generated in its month (the horizon fill
   * creates the next month's sessions later).
   */
  firstLessonDate(start: Date, occurrences: ScheduleOccurrence[], firstWeek: FirstWeekSession[] = []): Date {
    const startDay = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    const candidates: Date[] = [
      ...occurrences.map(o => new Date(o.date.getFullYear(), o.date.getMonth(), o.date.getDate())),
      ...firstWeek
        .map(s => {
          const [y, m, d] = (s.date ?? '').split('-').map(Number);
          return y && m && d ? new Date(y, m - 1, d) : null;
        })
        .filter((d): d is Date => !!d),
    ].filter(d => d.getTime() >= startDay.getTime());
    if (candidates.length === 0) return startDay;
    return candidates.reduce((min, d) => (d.getTime() < min.getTime() ? d : min));
  }

  /**
   * Edits an existing schedule: deletes ALL future-pending series sessions
   * (including months generated ahead), regenerates the remainder of this month
   * from the new slots (reusing the active series id when one exists), saves the
   * new template, then asks the service to refill the months ahead (auto-renew
   * only — turning it off therefore also drops the future months). The original
   * package_start_date is preserved. Resolves with the updated student.
   */
  updateSchedule(
    student: Student,
    tutor: Contact,
    slots: ScheduleSlot[],
    autoRenew: boolean,
    tutorsById: Map<string, Contact> = new Map(),
  ): Observable<Student> {
    const now = new Date();
    const updated: Student = {
      ...student,
      assigned_tutor_id: tutor.id,
      schedule: slots,
      auto_renew: autoRenew,
    };
    return this.sessionsService.getSessionsByStudent(student.id!).pipe(
      switchMap(existing => {
        const futurePending = this.futurePendingSeries(existing, now);
        const seriesIds = this.seriesIdsFor(
          slots, updated, this.activeSeriesIdByTutor(futurePending));
        // A lesson that was cancelled keeps its slot: the same time is not
        // booked again by a schedule edit (the service's fill does the same
        // for the months ahead).
        const cancelledStarts = this.cancelledTutoringStarts(existing);
        const sessions = this.buildSessions(student, tutor, this.buildOccurrences(slots, now), seriesIds, tutorsById)
          .filter(s => new Date(s.start_datetime!) > now)
          .filter(s => !cancelledStarts.has(new Date(s.start_datetime!).getTime()));
        const deletes$: Observable<unknown> = futurePending.length
          ? forkJoin(futurePending.map(s => this.sessionsService.deleteSession(s.id!)))
          : of([]);
        const create$: Observable<unknown> = sessions.length
          ? this.sessionsService.createSessions(sessions)
          : of(null);
        return deletes$.pipe(
          switchMap(() => create$),
          switchMap(() => this.studentService.updateStudent(updated)),
          switchMap(() => this.fillAhead(updated)),
          map(() => updated),
        );
      }),
    );
  }

  /**
   * Deletes a schedule: removes every future-pending series session, then
   * clears the template (empty schedule signals the backend to drop it) and turns
   * auto-renew off. History (past/finalized sessions) is preserved.
   */
  deleteSchedule(student: Student): Observable<Student> {
    const now = new Date();
    const cleared: Student = {...student, schedule: [], auto_renew: false};
    return this.sessionsService.getSessionsByStudent(student.id!).pipe(
      switchMap(existing => {
        const futurePending = this.futurePendingSeries(existing, now);
        const deletes$: Observable<unknown> = futurePending.length
          ? forkJoin(futurePending.map(s => this.sessionsService.deleteSession(s.id!)))
          : of([]);
        return deletes$.pipe(
          switchMap(() => this.studentService.updateStudent(cleared)),
          map(() => cleared),
        );
      }),
    );
  }
}
