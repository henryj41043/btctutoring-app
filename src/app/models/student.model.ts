import {StudentStatus} from '../enums/student-status.enum';
import {ScheduleSlot} from '../utils/proration';

/** A dated lot of remaining make-up minutes; expires 90 days after earned_date. */
export interface MakeupBatch {
  minutes: number;
  earned_date: string; // ISO
}

/**
 * One scheduled package change. `effective` ('YYYY-MM-01') is the key —
 * unique per student — so no synthetic id is needed.
 */
/** A one-off tutoring session in the start week (counts toward first-month proration). */
export interface FirstWeekSession {
  date: string; // 'YYYY-MM-DD'
  start_time: string; // 'HH:mm'
  end_time: string; // 'HH:mm'
  /** Absent = the student's primary tutor. */
  tutor_id?: string;
}

export interface PendingChange {
  package: string;
  /** 'YYYY-MM-DD', any future date. */
  effective: string;
  custom_monthly_cost?: number;
  custom_sessions_per_week?: number;
  custom_session_length_min?: number;
  /** The new package's weekly slots, swapped in at promotion (absent until set). */
  schedule?: ScheduleSlot[];
  /** The effective date this change's advance notice was sent for (backend-owned, carried through). */
  notice_sent?: string;
  /** Monthly price replacing the new package's price (absent = the standard price). */
  price_override?: number;
}

export class Student {
  id?: string;
  contact_id?: string;
  name?: string;
  birthday?: string;
  /** 'YYYY-MM-DD' trial-session date (per student; replaces contact.trial_date). */
  trial_date?: string;
  status?: StudentStatus;
  /** True once the student has finished onboarding; gates status/package/tutor/schedule edits. */
  onboarding_complete?: boolean;
  assigned_tutor_id?: string;
  package?: string;
  scholarship?: boolean;
  /** Enrolled in the "BTC & Me" group program — bills a flat monthly fee. */
  btc_and_me?: boolean;
  /** Monthly families: 15 = this student's month is due on the 15th; absent = the 1st. */
  billing_due_day?: number | null;
  /** Weekly recurring tutoring slots; the template auto-renew repeats each month. */
  schedule?: ScheduleSlot[];
  /** ISO date the student's package began; drives first-month proration. */
  package_start_date?: string;
  /** When true, next month's sessions + billing are generated automatically. */
  auto_renew?: boolean;
  /** Per-student package values for the CUSTOM package only. */
  custom_monthly_cost?: number;
  custom_sessions_per_week?: number;
  custom_session_length_min?: number;
  make_up_minutes?: number;
  /** Dated lots of remaining make-up minutes; each expires 90 days after earned_date. */
  make_up_batches?: MakeupBatch[];
  /** When true, make-up minutes never expire. */
  make_up_never_expire?: boolean;
  /** Extra tutor planning minutes credited per counted session (payroll). */
  extra_planning_minutes?: number;
  /** Per-tutor overrides of extra_planning_minutes ([] on save = clear all). */
  extra_planning_by_tutor?: {tutor_id: string; minutes: number}[];
  /**
   * Scheduled package changes, oldest effective first; each is applied by
   * the backend's 1st-of-month cron on its effective date ([] on save =
   * clear them all).
   */
  pending_changes?: PendingChange[];
  /** @deprecated Single-change scalars; read as a one-entry list, never written. */
  pending_package?: string;
  /** @deprecated See pending_changes. */
  pending_custom_monthly_cost?: number;
  /** @deprecated See pending_changes. */
  pending_custom_sessions_per_week?: number;
  /** @deprecated See pending_changes. */
  pending_custom_session_length_min?: number;
  /** @deprecated See pending_changes. */
  pending_package_effective?: string;
  /** @deprecated See pending_changes (schedule per entry). */
  pending_schedule?: ScheduleSlot[];
  /** @deprecated See pending_changes (notice_sent per entry). */
  pending_change_notice_sent?: string;
  /** Old package's prorated portion for a mid-month package-change month. */
  /** One-off sessions in the current package's start week ([] on save = clear). */
  first_week_sessions?: FirstWeekSession[];
  /** 'YYYY-MM-DD' last day of service, inclusive (null on save = clear). */
  service_end_date?: string | null;
  /** The status applied once service and make-ups have ended (default Past Student). */
  end_status?: string | null;
  /**
   * 'YYYY-MM-DD' last day a make-up may be held, on or after the service end
   * date (null on save = clear). Billing and regular sessions ignore it.
   */
  makeup_end_date?: string | null;
  /** Monthly price replacing the package's price for this student (null on save = clear). */
  price_override?: number | null;
  /** Percent (0-100) taken off this student's package charge (null on save = clear). */
  discount_percent?: number | null;
  discount_reason?: string | null;
  mid_month_prior_charge?: number;
  /** The 'YYYY-MM' the mid_month_prior_charge applies to (that month only). */
  mid_month_change_period?: string;
  /** @deprecated Replaced by package-driven scheduling; no longer read or written. */
  available_minutes?: number;
  /** Family display name — present only on `?include=contact_name` listings (read-only). */
  contact_name?: string;
  /** Family email — present only on `?include=contact_name` listings (read-only). */
  contact_email?: string;
}
