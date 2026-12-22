import {Component, DestroyRef, inject, OnInit} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {
  MAT_DIALOG_DATA,
  MatDialog,
  MatDialogActions,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import {MakeupEditDialog, MakeupEditResult} from '../makeup-edit-dialog/makeup-edit-dialog';
import {catchError, debounceTime, EMPTY, merge, of, switchMap} from 'rxjs';
import {FormArray, FormBuilder, FormGroup, FormsModule, ReactiveFormsModule, Validators} from '@angular/forms';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatButtonModule} from '@angular/material/button';
import {MatIconModule} from '@angular/material/icon';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {provideNativeDateAdapter} from '@angular/material/core';
import {PendingChange, Student} from '../models/student.model';
import {localDateKey, shortDateLabel, startGap, startGapMessage} from '../utils/start-gap';
import {Contact} from '../models/contact.model';
import {StudentStatus} from '../enums/student-status.enum';
import {StudentService} from '../services/student.service';
import {ScheduleService} from '../services/schedule.service';
import {BillingService} from '../services/billing.service';
import {formatMoney, lineSummary} from '../utils/statement-view';
import {PackageService} from '../services/package.service';
import {PackageRow} from '../models/package-row.model';
import {
  CUSTOM_PACKAGE,
  PackageCatalog,
  packageSelectOptions,
  round2,
  toCatalog,
} from '../utils/package-config';
import {availableMakeupMinutes} from '../utils/makeup';
import {
  changeDateBounds,
  earliestAffectedChange,
  monthKey,
  newChangesWithoutSchedule,
  pendingChangeNote,
  pendingChangesOf,
  validatePendingChanges,
} from '../utils/pending-package';
import {studentDisplayName} from '../utils/student-name';
import {contactDisplayName} from '../utils/contact-name';

export type StudentDialogMode = 'create' | 'edit' | 'delete';

/**
 * What the Student dialog closes with. `true` for a plain create/edit/delete;
 * an object when a mid-month package change needs the caller to open Manage
 * Schedule so the admin redefines the new package's slots, or when a new
 * scheduled change still needs its schedule defined (pending-schedule dialog
 * for that change's effective date).
 */
export type StudentDialogResult =
  | true
  | {
      openScheduleForStudentId?: string;
      openPendingScheduleFor?: {studentId: string; effective: string};
    };

/** Data needed to open the Student dialog. */
export interface StudentDialogData {
  mode: StudentDialogMode;
  contactId: string;
  student?: Student;
  tutors: Contact[];
  /** 'YYYY-MM-DD' of the student's first tutoring session, when the opener knows it. */
  firstLessonKey?: string;
  /** The family's billing cycle, so a monthly family can pick each student's due day. */
  billingCycle?: string;
}

/**
 * Create/edit/delete a single student. Replaces the old inline-card flow: a
 * create POSTs only once (on submit) instead of the placeholder-first pattern,
 * and every backend call swaps its button for a spinner + blocks double-submit.
 *
 * Onboarding gate: while a student is still in Onboarding status and not yet
 * marked complete, status/package/tutor/schedule stay hidden. Checking
 * "Onboarding Complete" auto-advances the student to Active Student and reveals
 * those fields for the same edit.
 */
@Component({
  selector: 'app-student-dialog',
  providers: [provideNativeDateAdapter()],
  imports: [
    MatDialogTitle,
    MatDialogContent,
    MatDialogActions,
    MatFormFieldModule,
    MatInputModule,
    MatSelectModule,
    MatCheckboxModule,
    MatDatepickerModule,
    MatButtonModule,
    MatIconModule,
    MatProgressSpinnerModule,
    ReactiveFormsModule,
    FormsModule,
  ],
  templateUrl: './student-dialog.html',
  styleUrl: './student-dialog.scss',
})
export class StudentDialog implements OnInit {
  readonly dialogRef = inject(MatDialogRef<StudentDialog>);
  private matDialog = inject(MatDialog);
  readonly data = inject<StudentDialogData>(MAT_DIALOG_DATA);
  private formBuilder: FormBuilder = inject(FormBuilder);
  private studentService: StudentService = inject(StudentService);
  private scheduleService: ScheduleService = inject(ScheduleService);
  private packageService: PackageService = inject(PackageService);
  private billingService: BillingService = inject(BillingService);
  private destroyRef: DestroyRef = inject(DestroyRef);

  protected readonly CUSTOM_PACKAGE = CUSTOM_PACKAGE;
  protected statusOptions: string[] = Object.values(StudentStatus);
  /** Active catalog packages by ascending price + Custom (+ any stored retired value). */
  protected packageOptions: string[] = [CUSTOM_PACKAGE];
  /** The admin-managed package catalog; loaded in ngOnInit. */
  protected catalog: PackageCatalog = {};
  protected mode: StudentDialogMode = 'create';
  protected tutors: Contact[] = [];
  /** True if the student began the dialog still in Onboarding status. */
  protected startedInOnboarding: boolean = false;
  // True while a backend request is in flight — swaps the button for a spinner
  // and blocks double-submit.
  protected submitting: boolean = false;
  protected readonly studentDisplayName = studentDisplayName;
  protected readonly contactDisplayName = contactDisplayName;
  protected hasError: boolean = false;
  protected errorMessage: string = '';

  // ── Leaving Active status: upcoming pending tutoring sessions are deleted ──
  /** The in-dialog confirmation is showing. */
  protected showDeactivateConfirm: boolean = false;
  /** The admin confirmed; the save proceeds and deletes the sessions after. */
  private deactivationConfirmed: boolean = false;
  /** Upcoming pending tutoring sessions found (null = count unavailable). */
  protected upcomingSessionCount: number | null = null;
  /** The student saved but the session cleanup failed — offer Retry / Close. */
  protected deleteSessionsFailed: boolean = false;
  private savedStudentId: string | undefined;

  protected studentForm!: FormGroup;

  ngOnInit(): void {
    this.mode = this.data.mode;
    this.tutors = this.data.tutors ?? [];
    const student: Student = this.data.student ?? {};
    // Catalog for the package selects; a stored retired (or unknown) value is
    // appended so an open form never blanks an existing selection.
    this.packageService.getPackages().pipe(
      catchError(() => of([] as PackageRow[])),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(rows => {
      this.catalog = toCatalog(rows);
      this.packageOptions = packageSelectOptions(this.catalog, [
        student.package,
        ...pendingChangesOf(student).map(c => c.package),
      ]);
    });
    this.startedInOnboarding =
      (student.status ?? StudentStatus.ONBOARDING) === StudentStatus.ONBOARDING;
    this.studentForm = this.formBuilder.group({
      id: [student.id ?? null],
      contact_id: [student.contact_id ?? this.data.contactId],
      // Optional: intake often starts before the family shares a name.
      name: [student.name ?? ''],
      birthday: [this.toDate(student.birthday)],
      status: [student.status ?? StudentStatus.ONBOARDING],
      onboarding_complete: [student.onboarding_complete ?? false],
      assigned_tutor_id: [student.assigned_tutor_id ?? ''],
      package: [student.package ?? ''],
      scholarship: [student.scholarship ?? false],
      btc_and_me: [student.btc_and_me ?? false],
      make_up_never_expire: [student.make_up_never_expire ?? false],
      // One row per scheduled change (schedule/notice stamp carried through).
      pending_changes: this.formBuilder.array(pendingChangesOf(student).map(c => this.pendingRow(c))),
      extra_planning_minutes: [student.extra_planning_minutes ?? null],
      custom_monthly_cost: [student.custom_monthly_cost ?? null],
      custom_sessions_per_week: [student.custom_sessions_per_week ?? null],
      custom_session_length_min: [student.custom_session_length_min ?? null],
      // Billing v2: a per-student monthly price and discount, on any package.
      price_override: [student.price_override ?? null, [Validators.min(0)]],
      discount_percent: [student.discount_percent ?? null, [Validators.min(0), Validators.max(100)]],
      discount_reason: [student.discount_reason ?? ''],
      // Monthly families: the day this student's month is due (client 2026-11-09).
      billing_due_day: [student.billing_due_day === 15 ? 15 : 1],
      // Billing v2: the last day of service and the status that follows it.
      service_end_date: [this.toDate((student.service_end_date ?? '').slice(0, 10))],
      end_status: [student.end_status ?? StudentStatus.PAST_STUDENT],
      // Client 2026-12-21: make-ups may run past the end date, up to this day.
      makeup_end_date: [this.toDate((student.makeup_end_date ?? '').slice(0, 10))],
      // Carried through untouched — owned by the Manage Schedule + billing flows.
      schedule: [student.schedule ?? null],
      // Set by Manage Schedule when the first schedule is created; an admin
      // can move it here (client 2026-10-13). Sent back unchanged when untouched.
      package_start_date: [this.toDate((student.package_start_date ?? '').slice(0, 10))],
      auto_renew: [student.auto_renew ?? false],
    });
    this.buildPlanningOverrideRows(student);
    this.watchPricing();
    this.lockCurrentPackage();
    // Client 2026-11-04: the start can move until the first lesson, never after.
    if (this.startLocked) {
      this.studentForm.controls['package_start_date'].disable();
    }
  }

  // ── End of service ──
  /** The statuses a student can take once service has ended. */
  protected readonly endStatusOptions: string[] = [
    StudentStatus.PAST_STUDENT, StudentStatus.MIA, StudentStatus.DECLINED_SERVICES,
  ];
  /** The earliest end date offered: today. */
  protected readonly today: Date = this.startOfDay(new Date());
  /** True when the pending confirmation is about an end date, not a status change. */
  protected confirmingEndDate: boolean = false;
  /** Sessions from this instant on are removed once the save succeeds (undefined = all upcoming). */
  private cleanupFrom: Date | undefined;
  /** The pending confirmation is about sessions rebuilt after a scheduled change was removed or re-dated. */
  protected confirmingRebuild: boolean = false;
  /** 'YYYY-MM-DD': sessions are rebuilt from this date once the old ones are removed. */
  private rebuildFromKey: string | undefined;
  /** The end date was cleared: the calendar is refilled after the save. */
  private endDateCleared: boolean = false;

  /** Offered to a student who is (or was) in service. */
  get showServiceEnd(): boolean {
    if (this.mode !== 'edit' || this.locked) {
      return false;
    }
    return this.data.student?.status === StudentStatus.ACTIVE_STUDENT || !!this.data.student?.service_end_date;
  }

  /** The end date being entered, as 'YYYY-MM-DD' (undefined when blank). */
  private get endDateKey(): string | undefined {
    return this.toDateString(this.studentForm.get('service_end_date')?.value) || undefined;
  }

  /** The earliest last day for make-ups offered: the end date, or today once that has passed. */
  get makeupEndMin(): Date {
    const end = this.toDate(this.endDateKey);
    return end && end.getTime() > this.today.getTime() ? end : this.today;
  }

  /** e.g. 'Oct 15, 2026' for the confirmation and hints. */
  protected get endDateLabel(): string {
    const date = this.toDate(this.endDateKey);
    return date ? date.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'}) : '';
  }

  /** Client policy: an end date needs at least one month's notice (a warning, never a block). */
  get shortNotice(): boolean {
    const end = this.toDate(this.endDateKey);
    if (!end || this.endDateKey === this.storedEndKey) {
      return false;
    }
    const earliest = new Date(this.today.getFullYear(), this.today.getMonth() + 1, this.today.getDate());
    return end.getTime() < earliest.getTime();
  }

  private get storedEndKey(): string | undefined {
    return (this.data.student?.service_end_date ?? '').slice(0, 10) || undefined;
  }

  private get storedStartKey(): string | undefined {
    return (this.data.student?.package_start_date ?? '').slice(0, 10) || undefined;
  }

  /**
   * The package start date is shown in edit mode once a package is set; while
   * the student is still onboarding, as soon as a start is stored:
   * that is when a start most often needs correcting (client 2026-11-04).
   */
  get showPackageStart(): boolean {
    if (this.mode !== 'edit' || !this.data.student?.package) {
      return false;
    }
    return !this.locked || !!this.storedStartKey;
  }

  /**
   * True once the first lesson's day has passed: from then on the start date
   * cannot move here (client 2026-11-04, a hard lock). Unlocked while no
   * lesson is known, or on the day of the first lesson itself.
   */
  get startLocked(): boolean {
    const first = this.data.firstLessonKey;
    return this.mode === 'edit' && !!first && first < localDateKey(new Date());
  }

  /** The hint under a locked start date. */
  get startLockedHint(): string {
    return this.data.firstLessonKey
      ? `Locked: the first lesson was ${shortDateLabel(this.data.firstLessonKey, true)}.`
      : '';
  }

  /**
   * Live warning under the start date: the entered start precedes the first
   * lesson on the calendar and schedule slots fall in between, which billing
   * would charge for (client 2026-10-30). Blank when the opener did not pass
   * the first lesson, or when nothing would be billed.
   */
  get startGapWarning(): string {
    const entered = this.studentForm?.controls['package_start_date']?.value as Date | string | null | undefined;
    const key = this.toDateString(entered) ?? this.storedStartKey;
    const gap = startGap(key, this.data.firstLessonKey, this.data.student?.schedule);
    return gap ? startGapMessage(gap) : '';
  }

  /**
   * The start date as it will be saved: the stored value when untouched
   * (whatever form it has), the new day at local midnight when moved, and
   * the stored value again when the field was blanked (it cannot be cleared
   * here). Returns the new key when it moved, else undefined.
   */
  private applyPackageStart(student: Student, entered: Date | string | null): string | undefined {
    const stored = this.data.student?.package_start_date ?? undefined;
    const key = this.toDateString(entered);
    if (!key || key === this.storedStartKey) {
      student.package_start_date = stored;
      return undefined;
    }
    student.package_start_date = `${key}T00:00:00`;
    return key;
  }

  private startOfDay(date: Date): Date {
    return new Date(date.getFullYear(), date.getMonth(), date.getDate());
  }

  /**
   * The end date / end status as they will be saved:
   * - leaving Active for an end status: the end date defaults to today (a
   *   future date entered alongside is pulled back — service stops now);
   * - back to Active with a past end date: the end date is cleared;
   * - otherwise the entered date, or null to clear a stored one.
   */
  private applyServiceEnd(student: Student): void {
    const todayKey = this.toDateString(this.today)!;
    const entered = this.endDateKey;
    const stored = this.storedEndKey;
    const endStatus = this.endStatusOptions.includes(student.status ?? '') ? student.status : undefined;
    this.endDateCleared = false;

    let end: string | undefined;
    if (this.leavingActive(student) && endStatus) {
      end = entered && entered <= todayKey ? entered : todayKey;
      student.end_status = endStatus;
    } else if (student.status === StudentStatus.ACTIVE_STUDENT) {
      const reactivated = this.data.student?.status !== StudentStatus.ACTIVE_STUDENT;
      end = reactivated && entered && entered < todayKey ? undefined : entered;
      student.end_status = end ? (student.end_status || StudentStatus.PAST_STUDENT) : undefined;
    } else {
      // Not in service (and not leaving it now): the stored values stand.
      end = stored;
      student.end_status = undefined;
    }

    if (end) {
      student.service_end_date = end;
    } else if (stored) {
      student.service_end_date = null;
      this.endDateCleared = student.status === StudentStatus.ACTIVE_STUDENT;
    } else {
      delete student.service_end_date;
    }
    if (!student.end_status) {
      delete student.end_status;
    }
    this.applyMakeupEnd(student);
  }

  /**
   * The last day for make-ups as it will be saved. It belongs to a student in
   * service with an end date: clearing that date, or leaving Active now,
   * drops it. A student already out of service keeps what is stored.
   */
  private applyMakeupEnd(student: Student): void {
    const inService = student.status === StudentStatus.ACTIVE_STUDENT;
    const entered = inService && student.service_end_date
      ? this.toDateString(this.studentForm.get('makeup_end_date')?.value)
      : undefined;
    if (entered) {
      student.makeup_end_date = entered;
    } else if (this.data.student?.makeup_end_date && (inService || this.leavingActive(student))) {
      student.makeup_end_date = null;
    } else {
      delete student.makeup_end_date;
    }
  }

  /**
   * What the save must clean up: every upcoming pending tutoring session
   * when leaving Active, or only those after a newly set end date.
   */
  private cleanupPlan(
    student: Student,
    changes: PendingChange[],
    movedStart?: string,
  ): {from?: Date; rebuildFrom?: string} | null {
    if (this.leavingActive(student)) {
      return {};
    }
    if (student.status !== StudentStatus.ACTIVE_STUDENT) {
      return null;
    }
    const end = student.service_end_date;
    const afterEnd = end && end !== this.storedEndKey
      ? new Date(this.toDate(end)!.getFullYear(), this.toDate(end)!.getMonth(), this.toDate(end)!.getDate() + 1)
      : undefined;
    // A scheduled change that was removed or re-dated leaves the sessions
    // generated on its schedule behind: they are removed and rebuilt.
    // A moved start date does the same from the earlier of the two dates.
    const startRebuild = movedStart && (this.data.student?.schedule ?? []).length > 0
      ? [movedStart, this.storedStartKey ?? movedStart].sort()[0]
      : undefined;
    const rebuildFrom = [
      earliestAffectedChange(pendingChangesOf(this.data.student), changes) ?? undefined,
      startRebuild,
    ].filter((key): key is string => !!key).sort()[0];
    const rebuildDate = this.toDate(rebuildFrom) ?? undefined;
    if (!afterEnd && !rebuildDate) {
      return null;
    }
    const from = afterEnd && rebuildDate
      ? (afterEnd.getTime() < rebuildDate.getTime() ? afterEnd : rebuildDate)
      : (afterEnd ?? rebuildDate);
    return rebuildFrom ? {from, rebuildFrom: this.toDateString(from)} : {from};
  }

  /** e.g. 'Oct 14, 2026': the date sessions are rebuilt from. */
  protected get rebuildLabel(): string {
    const date = this.toDate(this.rebuildFromKey);
    return date ? date.toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'}) : '';
  }

  // ── Custom pricing: live preview of this month's bill ──
  /** e.g. "This month: Pat $410.40 · family total $683.40" (blank = nothing to show). */
  protected pricingPreview: string = '';

  /** The pricing fields only apply to an enrolled student being edited. */
  get showPricing(): boolean {
    return this.mode === 'edit' && !this.locked && !!this.studentForm.get('package')?.value;
  }

  /**
   * A monthly family can pay each student's month on the 1st or the 15th.
   * Semi-monthly and weekly families have their own due dates.
   */
  get showDueDay(): boolean {
    const cycle = this.data.billingCycle ?? '';
    return !['semi_monthly', 'biweekly', 'weekly'].includes(cycle);
  }

  /** A Custom package already carries its own price; only the discount applies. */
  get showPriceOverride(): boolean {
    return this.studentForm.get('package')?.value !== CUSTOM_PACKAGE;
  }

  /**
   * The custom price / discount as they will be saved: a blank field clears
   * a stored value (null) and is otherwise left out of the payload.
   */
  private applyPricing(student: Student): void {
    const stored = this.data.student ?? {};
    const numberOf = (value: unknown): number | null =>
      value === null || value === undefined || value === '' || isNaN(Number(value)) ? null : Number(value);

    const price = this.showPriceOverride ? numberOf(student.price_override) : null;
    if (price !== null) {
      student.price_override = price;
    } else if (stored.price_override !== undefined && stored.price_override !== null) {
      student.price_override = null;
    } else {
      delete student.price_override;
    }

    const storedDay = stored.billing_due_day === 15 ? 15 : 1;
    const day = this.showDueDay && Number(student.billing_due_day) === 15 ? 15 : 1;
    if (day !== storedDay) {
      student.billing_due_day = day; // 1 = back to the 1st (the service removes it)
    } else {
      delete student.billing_due_day;
    }

    const percent = numberOf(student.discount_percent) || null;
    if (percent !== null) {
      student.discount_percent = percent;
      student.discount_reason = (student.discount_reason ?? '').trim();
    } else {
      delete student.discount_reason;
      if (stored.discount_percent !== undefined && stored.discount_percent !== null) {
        student.discount_percent = null;
      } else {
        delete student.discount_percent;
      }
    }
  }

  /** Re-prices this month on the service whenever a pricing field settles. */
  private watchPricing(): void {
    if (this.mode !== 'edit' || !this.data.student?.id) {
      return;
    }
    const controls = ['price_override', 'discount_percent'].map(name => this.studentForm.get(name)!.valueChanges);
    merge(...controls).pipe(
      debounceTime(400),
      switchMap(() => {
        const draft = this.pricingDraft();
        if (!draft) {
          return of(null);
        }
        const now = new Date();
        return this.billingService
          .previewStatement(monthKey(now.getFullYear(), now.getMonth()), draft)
          .pipe(catchError(() => of(null)));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(result => {
      const statement = result?.statement;
      if (!statement) {
        this.pricingPreview = '';
        return;
      }
      const own = statement.lines
        .filter(line => line.student_id === this.data.student!.id)
        .reduce((sum, line) => sum + line.net, 0);
      this.pricingPreview =
        `This month: ${studentDisplayName(this.data.student!)} ${formatMoney(round2(own))}` +
        ` · family total ${formatMoney(statement.total)}`;
    });
  }

  /**
   * The stored student with the form's pricing applied — null when the
   * fields are invalid or the package itself is being changed (that month
   * is priced by the package-change flow instead).
   */
  private pricingDraft(): Student | null {
    const form = this.studentForm;
    if (form.get('price_override')!.invalid || form.get('discount_percent')!.invalid) {
      return null;
    }
    if (form.get('package')!.value !== this.data.student!.package) {
      return null;
    }
    const draft: Student = {
      ...this.data.student!,
      price_override: form.get('price_override')!.value,
      discount_percent: form.get('discount_percent')!.value,
    };
    this.applyPricing(draft);
    return draft;
  }

  // ── Scheduled package changes: any future date inside the look-ahead ──
  /** The earliest (tomorrow) and latest (end of the look-ahead) change dates. */
  protected readonly changeBounds = changeDateBounds(new Date());
  /** Each row's preview of the month its change lands in (both partial lines). */
  private readonly rowPreviews = new Map<FormGroup, string[]>();

  // ── The current package: locked once service has started ──
  /** The admin unlocked the package to fix a data-entry mistake. */
  protected correctingPackage: boolean = false;

  /** Service has started: the package changes through a scheduled change. */
  get serviceStarted(): boolean {
    const stored = this.data.student;
    const start = (stored?.package_start_date ?? '').slice(0, 10);
    return this.mode === 'edit' && !!stored?.package && !!start && start <= this.toDateString(this.today)!;
  }

  get packageLocked(): boolean {
    return this.serviceStarted && !this.correctingPackage;
  }

  private readonly packageControls = [
    'package', 'custom_monthly_cost', 'custom_sessions_per_week', 'custom_session_length_min',
  ];

  private lockCurrentPackage(): void {
    for (const name of this.packageControls) {
      const control = this.studentForm.get(name)!;
      if (this.packageLocked) {
        control.disable({emitEvent: false});
      } else {
        control.enable({emitEvent: false});
      }
    }
  }

  /** Unlocks (or re-locks, restoring the stored values) the current package. */
  toggleCorrection(): void {
    this.correctingPackage = !this.correctingPackage;
    if (!this.correctingPackage) {
      const stored = this.data.student ?? {};
      this.studentForm.patchValue({
        package: stored.package ?? '',
        custom_monthly_cost: stored.custom_monthly_cost ?? null,
        custom_sessions_per_week: stored.custom_sessions_per_week ?? null,
        custom_session_length_min: stored.custom_session_length_min ?? null,
      });
    }
    this.lockCurrentPackage();
  }

  /** The custom price in effect for the current package, if any. */
  get currentCustomPrice(): number | null {
    if (!this.showPriceOverride) {
      return null;
    }
    const value: unknown = this.studentForm.get('price_override')?.value;
    if (value === null || value === undefined || value === '' || isNaN(Number(value)) || Number(value) < 0) {
      return null;
    }
    return Number(value);
  }

  protected formatMoney(value: number | null | undefined): string {
    return formatMoney(value);
  }

  /** The preview lines for a row ([] while incomplete or unavailable). */
  previewAt(index: number): string[] {
    return this.rowPreviews.get(this.pendingRows.at(index)) ?? [];
  }

  /** The scheduled-change rows (one FormGroup per change). */
  get pendingRows(): FormArray<FormGroup> {
    return this.studentForm.get('pending_changes') as FormArray<FormGroup>;
  }

  /**
   * One form row for a scheduled change. Editing the package definition
   * (package or any custom value) drops the row's carried schedule — those
   * slots belonged to the old definition — so the pending-schedule dialog
   * opens for it again after save.
   */
  private pendingRow(change: Partial<PendingChange> = {}): FormGroup {
    const hasPrice = typeof change.price_override === 'number';
    const row = this.formBuilder.group({
      package: [change.package ?? ''],
      custom_monthly_cost: [change.custom_monthly_cost ?? null],
      custom_sessions_per_week: [change.custom_sessions_per_week ?? null],
      custom_session_length_min: [change.custom_session_length_min ?? null],
      // A Date from the picker; 'YYYY-MM-DD' once saved.
      effective: [this.toDate(change.effective) as Date | string | null],
      // Price after the change: the package's standard price, the custom
      // price now in effect, or a new custom price.
      price_mode: [
        !hasPrice ? 'standard' : change.price_override === this.data.student?.price_override ? 'keep' : 'custom',
      ],
      price_override: [change.price_override ?? null, [Validators.min(0)]],
      // Carried through untouched — owned by the pending-schedule dialog.
      schedule: [change.schedule ?? null],
      // Backend-owned advance-notice stamp, carried through.
      notice_sent: [change.notice_sent ?? null],
    });
    for (const name of ['package', 'custom_monthly_cost', 'custom_sessions_per_week', 'custom_session_length_min']) {
      row.get(name)!.valueChanges.pipe(takeUntilDestroyed(this.destroyRef)).subscribe(() => {
        row.get('schedule')!.setValue(null, {emitEvent: false});
      });
    }
    this.watchRowPreview(row);
    return row;
  }

  /** Re-prices the month a change lands in whenever its row settles. */
  private watchRowPreview(row: FormGroup): void {
    row.valueChanges.pipe(
      debounceTime(400),
      switchMap(() => {
        const draft = this.changeDraft();
        const effective = this.toDateString(row.get('effective')!.value);
        if (!draft || !effective) {
          return of(null);
        }
        return this.billingService
          .previewStatement(effective.slice(0, 7), draft)
          .pipe(catchError(() => of(null)));
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(result => {
      const own = (result?.statement?.lines ?? []).filter(line => line.student_id === this.data.student?.id);
      this.rowPreviews.set(row, own.map(line => `${lineSummary(line, result?.statement?.month)}: ${formatMoney(line.net)}`));
    });
  }

  /** The stored student with the form's scheduled changes — null until they are valid. */
  private changeDraft(): Student | null {
    const stored = this.data.student;
    if (this.mode !== 'edit' || !stored?.id) {
      return null;
    }
    const changes = this.pendingChangesFromRows(this.pendingRows.getRawValue() as Record<string, unknown>[]);
    const error = validatePendingChanges(
      changes, stored.package, pendingChangesOf(stored).map(c => c.effective), new Date());
    return error ? null : {...stored, pending_changes: changes};
  }

  /** Adds a blank scheduled change, defaulting to the next 1st not already used. */
  addPendingChange(): void {
    const used = new Set(this.pendingRows.controls.map(r => this.toDateString(r.get('effective')?.value)));
    const now = new Date();
    let effective: string | undefined;
    for (let i = 1; i <= 3 && !effective; i++) {
      const first = this.toDateString(new Date(now.getFullYear(), now.getMonth() + i, 1))!;
      if (!used.has(first)) {
        effective = first;
      }
    }
    this.pendingRows.push(this.pendingRow({effective}));
  }

  removePendingChange(index: number): void {
    this.rowPreviews.delete(this.pendingRows.at(index));
    this.pendingRows.removeAt(index);
  }

  /** The row's summary, e.g. '→ Achieve from Sep 1' (null while incomplete). */
  pendingNoteAt(index: number): string | null {
    const row = this.pendingRows.at(index);
    return pendingChangeNote({
      package: row?.get('package')?.value || undefined,
      effective: this.toDateString(row?.get('effective')?.value),
    });
  }

  /** True when the row already carries slots for its package definition. */
  hasPendingScheduleAt(index: number): boolean {
    const schedule = this.pendingRows.at(index)?.get('schedule')?.value as unknown;
    return Array.isArray(schedule) && schedule.length > 0;
  }

  /**
   * Per-tutor extra-planning override rows (default + overrides model): one
   * row per effective tutor (assigned + per-slot, live and pending schedules)
   * plus any stored override's tutor. Shown only when the student actually
   * has several tutors (or stored overrides) — single-tutor students just use
   * the default field. Blank minutes = use the default.
   */
  protected planningOverrideRows: {tutor_id: string; label: string; minutes: number | null}[] = [];

  private buildPlanningOverrideRows(student: Student): void {
    const stored = new Map((student.extra_planning_by_tutor ?? [])
      .filter(o => !!o?.tutor_id)
      .map(o => [o.tutor_id, o.minutes]));
    const effective = new Set<string>();
    if (student.assigned_tutor_id) {
      effective.add(student.assigned_tutor_id);
    }
    const queuedSlots = pendingChangesOf(student).flatMap(c => c.schedule ?? []);
    for (const slot of [...(student.schedule ?? []), ...queuedSlots]) {
      if (slot?.tutor_id) {
        effective.add(slot.tutor_id);
      }
    }
    if (effective.size < 2 && stored.size === 0) {
      this.planningOverrideRows = [];
      return;
    }
    const ids = [...new Set([...effective, ...stored.keys()])];
    this.planningOverrideRows = ids.map(id => {
      const tutor = this.tutors.find(t => t.id === id);
      return {
        tutor_id: id,
        label: tutor ? contactDisplayName(tutor) : '(former tutor)',
        minutes: stored.get(id) ?? null,
      };
    });
  }

  /** The student's currently-available make-up minutes (shown read-only). */
  get makeupBalance(): number {
    return this.data.student ? availableMakeupMinutes(this.data.student) : 0;
  }

  /** Opens the ledger editor; a save patches the local student so the
   *  balance line refreshes without reloading the whole dialog. */
  editMakeupMinutes(): void {
    const student = this.data.student;
    if (!student) {
      return;
    }
    const ref = this.matDialog.open(MakeupEditDialog, {
      data: {student},
      width: '520px',
    });
    ref.afterClosed().subscribe((result: MakeupEditResult | null | undefined) => {
      if (result) {
        student.make_up_batches = result.make_up_batches;
        student.make_up_minutes = result.make_up_minutes;
      }
    });
  }

  /** In edit mode, the post-onboarding fields stay locked until onboarding is complete. */
  get locked(): boolean {
    return (
      this.startedInOnboarding &&
      !this.studentForm.get('onboarding_complete')?.value
    );
  }

  /** The Onboarding Complete toggle only makes sense for a student still onboarding. */
  get showOnboardingToggle(): boolean {
    return this.mode === 'edit' && this.startedInOnboarding;
  }

  /** Completing onboarding auto-advances the student from Onboarding to Active. */
  onOnboardingCompleteChange(complete: boolean): void {
    if (complete && this.studentForm.get('status')?.value === StudentStatus.ONBOARDING) {
      this.studentForm.get('status')?.setValue(StudentStatus.ACTIVE_STUDENT);
    }
  }

  cancel(): void {
    if (this.submitting) {
      return;
    }
    this.dialogRef.close();
  }

  save(): void {
    if (this.submitting) {
      return;
    }
    if (this.mode === 'create') {
      this.create();
    } else {
      this.update();
    }
  }

  private create(): void {
    this.submitting = true;
    this.hasError = false;
    // The name is optional at intake (families often haven't shared it yet);
    // status/onboarding_complete are set here (and defaulted again
    // server-side) so onboarding always starts clean.
    const student: Student = {
      contact_id: this.data.contactId,
      name: (this.studentForm.get('name')!.value ?? '').trim(),
      status: StudentStatus.ONBOARDING,
      onboarding_complete: false,
      make_up_minutes: 0,
    };
    this.studentService
      .createStudent(student)
      .pipe(
        catchError(error => {
          console.log(error);
          this.fail('Failed to create the student. Please try again.');
          return EMPTY;
        }),
      )
      .subscribe(() => this.dialogRef.close(true));
  }

  private update(): void {
    const {pending_changes: pendingRows, ...raw} = this.studentForm.getRawValue();
    const student: Student = {
      ...raw,
      name: (raw.name ?? '').trim(),
      birthday: this.toDateString(raw.birthday),
    };
    if (this.studentForm.get('price_override')!.invalid) {
      this.fail('The custom monthly price must be $0 or more.');
      return;
    }
    if (this.studentForm.get('discount_percent')!.invalid) {
      this.fail('The discount must be between 0 and 100 percent.');
      return;
    }
    this.applyPricing(student);
    this.applyServiceEnd(student);
    if (student.service_end_date && student.makeup_end_date && student.makeup_end_date < student.service_end_date) {
      this.fail("The last day for make-ups can't be before the service end date.");
      return;
    }
    const movedStart = this.applyPackageStart(student, raw.package_start_date);
    const changes = this.pendingChangesFromRows(pendingRows as Record<string, unknown>[]);
    if (movedStart && changes.some(c => c.effective && c.effective <= movedStart)) {
      this.fail('The package start date must be before the first scheduled change.');
      return;
    }
    // Per-tutor planning overrides: blank rows mean "use the default". An
    // explicit [] only goes out when stored overrides are being cleared —
    // otherwise the key is omitted so the backend leaves the field alone.
    const overrides = this.planningOverrideRows
      .filter(r => r.minutes !== null && r.minutes !== undefined && !isNaN(Number(r.minutes)))
      .map(r => ({tutor_id: r.tutor_id, minutes: Number(r.minutes)}));
    if (overrides.length > 0) {
      student.extra_planning_by_tutor = overrides;
    } else if ((this.data.student?.extra_planning_by_tutor ?? []).length > 0) {
      student.extra_planning_by_tutor = [];
    } else {
      delete student.extra_planning_by_tutor;
    }
    const storedChanges = pendingChangesOf(this.data.student);
    const pendingError = validatePendingChanges(
      changes, student.package, storedChanges.map(c => c.effective), new Date());
    if (pendingError) {
      this.fail(pendingError);
      return;
    }
    if (changes.length === 0 && storedChanges.length === 0) {
      // Nothing scheduled before or after — omit the key entirely so a plain
      // save never issues a gratuitous backend $REMOVE.
      delete student.pending_changes;
    } else {
      student.pending_changes = changes; // [] = clear them all
    }
    const cleanup = this.cleanupPlan(student, changes, movedStart);
    if (cleanup && !this.deactivationConfirmed) {
      this.cleanupFrom = cleanup.from;
      this.rebuildFromKey = cleanup.rebuildFrom;
      this.confirmingRebuild = !!cleanup.rebuildFrom;
      this.confirmingEndDate = !!cleanup.from && !cleanup.rebuildFrom;
      this.promptDeactivation(student.id!);
      return;
    }
    this.submitting = true;
    this.hasError = false;
    // A corrected current package needs its slots redefined first; the
    // pending-schedule dialog can follow on a later edit. Otherwise the first
    // new/edited change without a schedule gets its slots defined next.
    const prior = this.data.student;
    const packageChanged = !!prior?.package && prior.package !== student.package;
    const scheduleTarget = packageChanged
      ? undefined
      : newChangesWithoutSchedule(this.data.student, changes)[0];
    this.studentService
      .updateStudent(student)
      .pipe(
        catchError(error => {
          console.log(error);
          this.fail('Failed to save the student. Please try again.');
          return EMPTY;
        }),
      )
      .subscribe(() => {
        const finish = () => {
          if (packageChanged) {
            this.dialogRef.close({openScheduleForStudentId: student.id});
          } else if (scheduleTarget && student.id) {
            this.dialogRef.close({
              openPendingScheduleFor: {studentId: student.id, effective: scheduleTarget.effective},
            });
          } else {
            this.dialogRef.close(true);
          }
        };
        if (this.deactivationConfirmed && student.id) {
          this.savedStudentId = student.id;
          this.deleteUpcomingSessions(finish);
        } else if (this.endDateCleared) {
          // Service continues: put the coming months back on the calendar.
          this.scheduleService.fillAhead(student).subscribe(() => finish());
        } else {
          finish();
        }
      });
  }

  /** Edit mode, stored Active, saving as anything else (client rule 2026-09-14). */
  private leavingActive(student: Student): boolean {
    return (
      this.mode === 'edit' &&
      this.data.student?.status === StudentStatus.ACTIVE_STUDENT &&
      student.status !== StudentStatus.ACTIVE_STUDENT
    );
  }

  /**
   * Counts the upcoming pending tutoring sessions and shows the confirmation;
   * with none there is nothing to warn about, so the save just proceeds. A
   * failed count still prompts (without a number) — never silently deletes.
   */
  private promptDeactivation(studentId: string): void {
    this.submitting = true;
    this.hasError = false;
    const upcoming = this.cleanupFrom
      ? this.scheduleService.futurePendingTutoring(studentId, new Date(), {from: this.cleanupFrom})
      : this.scheduleService.futurePendingTutoring(studentId);
    upcoming
      .pipe(catchError(() => of(null)))
      .subscribe(sessions => {
        this.submitting = false;
        if (sessions && sessions.length === 0) {
          this.deactivationConfirmed = true;
          this.update();
          return;
        }
        this.upcomingSessionCount = sessions ? sessions.length : null;
        this.showDeactivateConfirm = true;
      });
  }

  confirmDeactivation(): void {
    this.showDeactivateConfirm = false;
    this.deactivationConfirmed = true;
    this.save();
  }

  cancelDeactivation(): void {
    this.showDeactivateConfirm = false;
  }

  /** The student is saved; delete the sessions, then close via `finish`. */
  private deleteUpcomingSessions(finish: () => void): void {
    this.submitting = true;
    this.hasError = false;
    this.deleteSessionsFailed = false;
    const removal = this.cleanupFrom
      ? this.scheduleService.deleteFuturePendingSessions(this.savedStudentId!, new Date(), {from: this.cleanupFrom})
      : this.scheduleService.deleteFuturePendingSessions(this.savedStudentId!);
    removal
      .pipe(
        // Rebuild on the schedule that now applies once the old sessions are gone.
        switchMap(() => this.rebuildFromKey
          ? this.scheduleService.rebuildFrom(this.savedStudentId!, this.rebuildFromKey)
          : of(null)),
        catchError(error => {
          console.log(error);
          this.deleteSessionsFailed = true;
          this.fail(this.rebuildFromKey
            ? 'Student saved, but rebuilding the upcoming sessions failed.'
            : 'Student saved, but removing the upcoming sessions failed.');
          return EMPTY;
        }),
      )
      .subscribe(() => finish());
  }

  /** Retry ONLY the session cleanup (the student is already saved). */
  retryDeleteSessions(): void {
    this.deleteUpcomingSessions(() => this.dialogRef.close(true));
  }

  /** Give up on the cleanup; the saved student still closes normally. */
  closeAfterSaveWithoutCleanup(): void {
    this.dialogRef.close(true);
  }

  /** Form rows → scheduled changes (optional fields only when set). */
  private pendingChangesFromRows(rows: Record<string, unknown>[]): PendingChange[] {
    return (rows ?? []).map(row => {
      const change: PendingChange = {
        package: (row['package'] as string) ?? '',
        effective: this.toDateString(row['effective'] as Date | string | null) ?? '',
      };
      for (const key of ['custom_monthly_cost', 'custom_sessions_per_week', 'custom_session_length_min'] as const) {
        const value = row[key];
        if (value !== null && value !== undefined && value !== '' && !isNaN(Number(value))) {
          change[key] = Number(value);
        }
      }
      const price = this.priceOfRow(row);
      if (price !== undefined) {
        change.price_override = price;
      }
      const schedule = row['schedule'];
      if (Array.isArray(schedule) && schedule.length > 0) {
        change.schedule = schedule;
      }
      if (typeof row['notice_sent'] === 'string' && row['notice_sent']) {
        change.notice_sent = row['notice_sent'];
      }
      return change;
    });
  }

  /**
   * The custom price a row carries: none for a Custom package (it has its
   * own cost) or the standard price; the price now in effect for 'keep'; the
   * entered amount for 'custom' (NaN when blank, so validation rejects it).
   */
  private priceOfRow(row: Record<string, unknown>): number | undefined {
    if (row['package'] === CUSTOM_PACKAGE) {
      return undefined;
    }
    if (row['price_mode'] === 'keep') {
      return this.currentCustomPrice ?? undefined;
    }
    if (row['price_mode'] === 'custom') {
      const value = row['price_override'];
      return value === null || value === undefined || value === '' ? NaN : Number(value);
    }
    return undefined;
  }

  confirmDelete(): void {
    if (this.submitting) {
      return;
    }
    const id = this.data.student?.id;
    if (!id) {
      this.dialogRef.close();
      return;
    }
    this.submitting = true;
    this.hasError = false;
    this.studentService
      .deleteStudent(id)
      .pipe(
        catchError(error => {
          console.log(error);
          this.fail('Failed to delete the student. Please try again.');
          return EMPTY;
        }),
      )
      .subscribe(() => this.dialogRef.close(true));
  }

  private fail(message: string): void {
    this.errorMessage = message;
    this.hasError = true;
    this.submitting = false;
  }

  /** 'YYYY-MM-DD' → a local Date (avoids the UTC-parse off-by-one on the day). */
  private toDate(value?: string | null): Date | null {
    if (!value) {
      return null;
    }
    const [year, month, day] = value.split('-').map(Number);
    if (!year || !month || !day) {
      return new Date(value);
    }
    return new Date(year, month - 1, day);
  }

  /** Date → 'YYYY-MM-DD' from local components (matches how birthdays are stored). */
  private toDateString(value?: Date | string | null): string | undefined {
    if (!value) {
      return undefined;
    }
    if (typeof value === 'string') {
      return value;
    }
    const year = value.getFullYear();
    const month = `${value.getMonth() + 1}`.padStart(2, '0');
    const day = `${value.getDate()}`.padStart(2, '0');
    return `${year}-${month}-${day}`;
  }
}
