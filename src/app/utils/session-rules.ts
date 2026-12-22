import {Session} from '../models/session.model';
import {Student} from '../models/student.model';
import {SessionStatus} from '../enums/session-status.enum';
import {SessionType} from '../enums/session-type.enum';
import {CUSTOM_PACKAGE, PackageDef} from './package-config';
import {availableMakeupMinutes, makeupEndInstant, makeupsExtended} from './makeup';
import {durationOf} from './session-times';

/** Allowed trial lengths in minutes (client policy 2026-09-22: 45, or 30). */
export const TRIAL_LENGTHS_MIN: readonly number[] = [45, 30];

/**
 * Returns an error if a session's duration violates its type's length rules:
 * trials are 45 minutes (or 30) by policy, and tutoring sessions may not
 * exceed the length the student's package allows per session. ADMIN/MAKE_UP,
 * custom trials and unconfigured packages aren't constrained (make-up is already bounded by
 * the make-up minutes bank).
 */
export function validateSessionLength(
  type: SessionType,
  durationMinutes: number,
  def: PackageDef | null,
  student: Student | undefined,
): string | null {
  if (type === SessionType.TRIAL) {
    return TRIAL_LENGTHS_MIN.includes(durationMinutes)
      ? null
      : 'Trial sessions are 45 minutes, or 30 if the student can\'t manage the full session.';
  }
  if (type === SessionType.GROUP) {
    return durationMinutes === 45
      ? null
      : 'BTC & Me sessions are always exactly 45 minutes.';
  }
  if (type !== SessionType.TUTORING) return null;
  if (!def) return null;
  const cap = maxSessionLength(def, student);
  if (durationMinutes > cap) {
    return `This session is ${durationMinutes} min, but ${student?.name ?? 'this student'}'s `
      + `${student?.package} package allows up to ${cap} min per session.`;
  }
  return null;
}

/**
 * The longest session a student's package allows. CUSTOM packages may give
 * each schedule slot its own length, so the cap is the LONGEST scheduled slot
 * (never below the package's default length); fixed packages cap at the
 * package length as before.
 */
function maxSessionLength(def: PackageDef, student: Student | undefined): number {
  if (student?.package !== CUSTOM_PACKAGE) {
    return def.sessionLengthMin;
  }
  const slotLengths = (student.schedule ?? [])
    .map(slot => timeToMinutes(slot.end_time) - timeToMinutes(slot.start_time))
    .filter(minutes => minutes > 0);
  return Math.max(def.sessionLengthMin, ...slotLengths);
}

/** 'HH:mm' → minutes since midnight (0 for blanks). */
function timeToMinutes(time: string | undefined): number {
  const [h, m] = (time ?? '').split(':').map(Number);
  return (h || 0) * 60 + (m || 0);
}

/**
 * Total existing PENDING make-up minutes already committed for a student,
 * excluding any session ids handled by the current operation.
 */
export function pendingMakeupMinutesFor(
  existing: Session[],
  studentId: string | undefined,
  excludeIds: Set<string>,
): number {
  return existing
    .filter(s =>
      s.student_id === studentId &&
      s.type === SessionType.MAKE_UP &&
      s.status === SessionStatus.PENDING &&
      !excludeIds.has(s.id ?? ''),
    )
    .reduce((sum, s) => sum + durationOf(s), 0);
}

/**
 * Pending (scheduled but not yet finalized) make-up minutes per student id —
 * the same "committed" rule validateMakeupPendingBalance uses, aggregated for
 * the contact page and the Make-up Report. Students with no pending make-up
 * are absent from the map (read with `?? 0`).
 */
export function scheduledMakeupMinutesByStudent(sessions: Session[]): Map<string, number> {
  const byStudent = new Map<string, number>();
  for (const s of sessions) {
    if (!s.student_id || s.type !== SessionType.MAKE_UP || s.status !== SessionStatus.PENDING) {
      continue;
    }
    byStudent.set(s.student_id, (byStudent.get(s.student_id) ?? 0) + durationOf(s));
  }
  return byStudent;
}

/** Make-up minutes still to be scheduled: the available balance less what is already pending (never negative). */
export function makeupMinutesLeftToSchedule(available: number, scheduled: number): number {
  return Math.max(0, available - scheduled);
}

/**
 * "270 · 120 scheduled · 150 left": the available balance with what is
 * already scheduled and what remains to book. Just the balance while the
 * scheduled total is unknown (null).
 */
export function makeupSummary(available: number, scheduled: number | null): string {
  if (scheduled === null) return `${available}`;
  return `${available} · ${scheduled} scheduled · ${makeupMinutesLeftToSchedule(available, scheduled)} left`;
}

/**
 * The start_datetime window used to fetch sessions for the scheduled make-up
 * tallies: a year either side of today. Pending make-ups outside it are stale
 * enough that a full-table read isn't worth the cost.
 */
export function scheduledMakeupRange(now: Date = new Date()): {from: string; to: string} {
  const from = new Date(now.getFullYear() - 1, now.getMonth(), now.getDate());
  const to = new Date(now.getFullYear() + 1, now.getMonth(), now.getDate());
  return {from: from.toISOString(), to: to.toISOString()};
}

/**
 * Validates that a student's total pending make-up minutes stay within their
 * make-up balance after adding `addMinutes`. Returns an error message or null.
 */
export function validateMakeupPendingBalance(
  student: Student,
  addMinutes: number,
  existing: Session[],
  excludeIds: Set<string> = new Set(),
): string | null {
  const balance = availableMakeupMinutes(student);
  const projected = pendingMakeupMinutesFor(existing, student.id, excludeIds) + addMinutes;
  if (projected > balance) {
    return `Not enough make-up minutes. ${student.name} has ${balance} min `
      + `but this would commit ${projected} pending min.`;
  }
  return null;
}

/**
 * The same rule against the service's own count of pending make-up minutes
 * (every tutor, any date), which the loaded calendar months cannot give.
 * `alreadyScheduled` must leave out the session being edited.
 */
export function validateMakeupAgainstScheduled(
  student: Student,
  addMinutes: number,
  alreadyScheduled: number,
): string | null {
  const balance = availableMakeupMinutes(student);
  const projected = alreadyScheduled + addMinutes;
  if (projected > balance) {
    return `Not enough make-up minutes. ${student.name} has ${balance} min `
      + `but this would commit ${projected} pending min.`;
  }
  return null;
}

/** Whether finalizing a session of this type/status changes the student's minute banks. */
/**
 * A make-up can't be scheduled after the student's last day of service, or
 * the later day an admin allowed make-ups through: the minutes expire then.
 */
export function makeupAfterServiceEndError(student: Student, sessionDate: Date | null | undefined): string | null {
  const end = makeupEndInstant(student);
  if (!end || !sessionDate || sessionDate.getTime() <= end.getTime()) {
    return null;
  }
  const label = end.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'});
  const rule = makeupsExtended(student) ? `make-ups are allowed through ${label}` : `service ends ${label}`;
  return `${student.name ?? 'This student'}'s ${rule}. Make-up sessions can't be scheduled after that date.`;
}

export function mutatesStudent(type: SessionType, status: SessionStatus): boolean {
  // Trials, custom trials and BTC & Me group sessions never touch the make-up
  // bank — a cancelled one banks nothing (a trial is not billed, and group
  // billing is a flat monthly fee).
  if (type === SessionType.TRIAL || type === SessionType.CUSTOM_TRIAL || type === SessionType.GROUP) {
    return false;
  }
  if (type === SessionType.MAKE_UP) {
    // A cancelled make-up neither banks nor deducts — the session just leaves
    // Pending, releasing its committed minutes back to the schedulable balance.
    return status === SessionStatus.COMPLETED || status === SessionStatus.NO_CALL_NO_SHOW;
  }
  // Regular tutoring only mutates the student when cancelled (minutes are banked).
  return status === SessionStatus.CANCELLED;
}
