import {Component, DestroyRef, inject, OnInit} from '@angular/core';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import {FormsModule} from '@angular/forms';
import {MatButtonModule} from '@angular/material/button';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {
  MAT_DIALOG_DATA,
  MatDialogActions,
  MatDialogContent,
  MatDialogRef,
  MatDialogTitle,
} from '@angular/material/dialog';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatSelectModule} from '@angular/material/select';
import {MatDatepickerModule} from '@angular/material/datepicker';
import {MatSlideToggleModule} from '@angular/material/slide-toggle';
import {MatIconModule} from '@angular/material/icon';
import {provideNativeDateAdapter} from '@angular/material/core';
import {catchError, EMPTY, of, switchMap, take} from 'rxjs';
import {FirstWeekSession, PendingChange, Student} from '../models/student.model';
import {Contact} from '../models/contact.model';
import {ScheduleSlot} from '../utils/proration';
import {Weekday, WEEKDAY_LABELS} from '../enums/weekday.enum';
import {localDateKey} from '../utils/start-gap';
import {CUSTOM_PACKAGE, PackageCatalog, PackageDef, resolvePackageDef, toCatalog} from '../utils/package-config';
import {ScheduleService} from '../services/schedule.service';
import {StudentService} from '../services/student.service';
import {ContactService} from '../services/contact.service';
import {AuthService} from '../services/auth.service';
import {PackageService} from '../services/package.service';
import {PackageRow} from '../models/package-row.model';
import {findPendingChange, pendingChangeNote, pendingChangesOf, withPendingSchedule} from '../utils/pending-package';
import {groupSlotsByEffectiveTutor} from '../utils/slot-tutor';
import {messageOf} from '../utils/http-error';
import {contactDisplayName} from '../utils/contact-name';
import {StaffStatus} from '../enums/staff-status.enum';
import {Service} from '../enums/service.enum';

/** Data needed to open the Manage Schedule dialog. */
/** The latest weekly start time offered: 11:00 PM (client 2026-11-23, late lessons). */
const LATEST_START_MIN = 23 * 60;
const PAST_MIDNIGHT_MESSAGE = 'A session must end before midnight. Please choose an earlier start time.';

export interface ManageScheduleDialogData {
  student: Student;
  tutor?: Contact;
  /**
   * Pending mode: the effective date ('YYYY-MM-DD') of the SCHEDULED package
   * change whose slots are being edited. Validates against that change's
   * package definition and persists only that change's schedule inside
   * pending_changes. Pending sessions already generated from that date on
   * are removed and refilled by the service; the live
   * schedule/package_start_date/auto_renew stay untouched.
   */
  pendingEffective?: string;
}

/** A schedule slot being edited (weekday not chosen yet until picked). */
interface ScheduleSlotInput {
  weekday: Weekday | null;
  start_time: string; // 'HH:mm'
  /** Per-slot tutor override; null = the student's primary tutor. */
  tutor_id: string | null;
  /** CUSTOM packages only: this slot's length; null = the package default. */
  length_min: number | null;
}

/** A first-week one-off session being entered. */
interface FirstWeekInput {
  date: Date | null;
  start_time: string; // 'HH:mm'
  /** null = the package's session length. */
  length_min: number | null;
  /** null = the student's primary tutor. */
  tutor_id: string | null;
}

/** The start week: the start date and the six days after it. */
export const FIRST_WEEK_DAYS = 7;

@Component({
  selector: 'app-manage-schedule-dialog',
  providers: [provideNativeDateAdapter()],
  imports: [
    MatDialogTitle,
    MatDialogContent,
    MatDialogActions,
    MatFormFieldModule,
    MatInputModule,
    FormsModule,
    MatButtonModule,
    MatProgressSpinnerModule,
    MatDatepickerModule,
    MatSelectModule,
    MatSlideToggleModule,
    MatIconModule,
  ],
  templateUrl: './manage-schedule-dialog.html',
  standalone: true,
  styleUrl: './manage-schedule-dialog.scss',
})
export class ManageScheduleDialog implements OnInit {
  protected readonly contactDisplayName = contactDisplayName;
  readonly dialogRef = inject(MatDialogRef<ManageScheduleDialog>);
  readonly data = inject<ManageScheduleDialogData>(MAT_DIALOG_DATA);
  private scheduleService: ScheduleService = inject(ScheduleService);
  private studentService: StudentService = inject(StudentService);
  private contactService: ContactService = inject(ContactService);
  private authService: AuthService = inject(AuthService);
  private packageService: PackageService = inject(PackageService);
  private destroyRef: DestroyRef = inject(DestroyRef);

  student!: Student;
  tutor?: Contact;
  def: PackageDef | null = null;
  /** The admin-managed package catalog; the slot setup runs once it lands. */
  protected catalog: PackageCatalog = {};
  isEdit: boolean = false;
  pendingMode: boolean = false;
  /** The scheduled change being edited in pending mode (undefined when it no longer exists). */
  protected change: PendingChange | undefined;

  scheduleSlots: ScheduleSlotInput[] = [];
  startDate: Date | undefined;
  autoRenew: boolean = true;
  /** Active tutors offered as per-slot overrides. */
  tutorOptions: Contact[] = [];
  /** Every resolvable tutor contact (options + fetched former staff). */
  private staffById = new Map<string, Contact>();

  /** One-off sessions of the start week (create mode only). */
  firstWeek: FirstWeekInput[] = [];

  errorMessage: string = '';
  hasError: boolean = false;
  saving: boolean = false;

  // Availability override (admin) / hard block (tutor), mirroring the session dialog.
  showAvailabilityConfirm: boolean = false;
  availabilityTutorName: string = '';
  availabilityFailCount: number = 0;
  /** Per-tutor availability failure summary for the confirm block. */
  availabilityMessage: string = '';
  private availabilityOverridden: boolean = false;

  // Delete confirmation.
  showDeleteConfirm: boolean = false;

  readonly weekdayOptions: Weekday[] = Object.values(Weekday);
  readonly weekdayLabels = WEEKDAY_LABELS;
  /** 15-min increments 6:00 AM–11:00 PM as { value: 'HH:mm', label: '1:00 PM' }. */
  readonly timeOptions: {value: string; label: string}[] = this.buildTimeOptions();
  /** Per-slot length choices for CUSTOM packages (minutes). */
  readonly lengthOptions: number[] = [15, 30, 45, 60, 75, 90, 105, 120];

  /** CUSTOM packages may vary each slot's length; fixed packages never do. */
  get isCustomPackage(): boolean {
    const pkg = this.pendingMode ? this.change?.package : this.student.package;
    return pkg === CUSTOM_PACKAGE;
  }

  /** First-week sessions are entered when a schedule is first set up. */
  get showFirstWeek(): boolean {
    return !this.pendingMode && !this.isEdit;
  }

  /** The one-off sessions already stored for this schedule's start week (shown read-only when editing). */
  get storedFirstWeek(): string[] {
    if (this.pendingMode || !this.isEdit) {
      return [];
    }
    return (this.student.first_week_sessions ?? []).map(s => {
      const date = this.parseDateKey(s.date);
      const label = date
        ? date.toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric'})
        : s.date;
      const time = this.timeOptions.find(t => t.value === s.start_time)?.label ?? s.start_time;
      return `${label}, ${time}`;
    });
  }

  /** The first and last day a first-week session may fall on. */
  get firstWeekMin(): Date | null {
    return this.startDate
      ? new Date(this.startDate.getFullYear(), this.startDate.getMonth(), this.startDate.getDate())
      : null;
  }

  get firstWeekMax(): Date | null {
    return this.startDate
      ? new Date(this.startDate.getFullYear(), this.startDate.getMonth(),
          this.startDate.getDate() + FIRST_WEEK_DAYS - 1)
      : null;
  }

  /**
   * Where the schedule's first lesson lands for the picked start: the
   * earliest generated occurrence or one-off on or after it. Billing starts
   * there, so the start date is moved up to it on save when it is later.
   */
  get firstLessonLabel(): string {
    if (!this.startDate || this.isEdit || this.pendingMode) return '';
    const slots = this.scheduleSlots
      .filter(s => !!s.weekday && !!s.start_time)
      .map(s => ({weekday: s.weekday as Weekday, start_time: s.start_time, end_time: s.start_time}));
    if (slots.length === 0) return '';
    const firstWeek = this.firstWeek
      .filter(r => r.date instanceof Date)
      .map(r => ({date: localDateKey(r.date as Date), start_time: r.start_time, end_time: r.start_time}));
    const first = this.scheduleService.firstLessonDate(
      this.startDate, this.scheduleService.buildOccurrences(slots, this.startDate), firstWeek);
    const start = new Date(this.startDate.getFullYear(), this.startDate.getMonth(), this.startDate.getDate());
    if (first.getTime() <= start.getTime()) return '';
    const label = first.toLocaleDateString('en-US', {weekday: 'short', month: 'short', day: 'numeric'});
    return `First lesson: ${label}. Billing starts there, so the start date will be saved as ${label}.`;
  }

  addFirstWeekSession(): void {
    this.firstWeek = [...this.firstWeek, {date: null, start_time: '', length_min: null, tutor_id: null}];
  }

  removeFirstWeekSession(index: number): void {
    this.firstWeek = this.firstWeek.filter((_, i) => i !== index);
  }

  /**
   * The entered one-off sessions as they will be saved, or an error message
   * when a row is incomplete or falls outside the start week.
   */
  private firstWeekSessions(): FirstWeekSession[] | string {
    if (!this.showFirstWeek) {
      return [];
    }
    const min = this.firstWeekMin!;
    const max = this.firstWeekMax!;
    const sessions: FirstWeekSession[] = [];
    for (const row of this.firstWeek) {
      if (!row.date || !row.start_time) {
        return 'Please choose a date and start time for every first-week session.';
      }
      const day = new Date(row.date.getFullYear(), row.date.getMonth(), row.date.getDate());
      if (day < min || day > max) {
        return 'A first-week session must fall within seven days of the start date.';
      }
      if (this.runsPastMidnight(row.start_time, row.length_min ?? this.def!.sessionLengthMin)) {
        return PAST_MIDNIGHT_MESSAGE;
      }
      const month = `${day.getMonth() + 1}`.padStart(2, '0');
      const date = `${day.getFullYear()}-${month}-${`${day.getDate()}`.padStart(2, '0')}`;
      sessions.push({
        date,
        start_time: row.start_time,
        end_time: this.scheduleService.addMinutesToTime(
          row.start_time, row.length_min ?? this.def!.sessionLengthMin),
        ...(row.tutor_id ? {tutor_id: row.tutor_id} : {}),
      });
    }
    return sessions;
  }

  /** Pending mode opened for a change that is no longer on the student. */
  get missingChange(): boolean {
    return this.pendingMode && !this.change;
  }

  ngOnInit(): void {
    this.student = this.data.student;
    this.tutor = this.data.tutor;
    this.pendingMode = !!this.data.pendingEffective;
    this.change = findPendingChange(this.student, this.data.pendingEffective);
    this.loadTutorOptions();
    // The whole slot setup needs the resolved def (slotLength reads it), so it
    // runs once the catalog lands — synchronously on reopen (SWR cache).
    // take(1): the SWR refresh must not re-run setup over in-progress edits.
    this.packageService.getPackages().pipe(
      catchError(() => of([] as PackageRow[])),
      take(1),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(rows => {
      this.catalog = toCatalog(rows);
      this.setUpSlots();
    });
  }

  private setUpSlots(): void {
    if (this.pendingMode) {
      // The slots being edited belong to the FUTURE package of ONE change.
      if (!this.change) {
        this.def = null;
        this.scheduleSlots = [];
        return;
      }
      this.def = resolvePackageDef(this.change.package || undefined, this.catalog, {
        monthlyCost: this.change.custom_monthly_cost,
        sessionsPerWeek: this.change.custom_sessions_per_week,
        sessionLengthMin: this.change.custom_session_length_min,
      });
      this.scheduleSlots = (this.change.schedule ?? []).map(
        s => ({weekday: s.weekday, start_time: s.start_time, tutor_id: s.tutor_id ?? null,
               length_min: this.slotLength(s)}));
      this.seedScheduleSlots();
      return;
    }
    this.def = this.scheduleService.resolveDef(this.student, this.catalog);
    const existing = this.student.schedule ?? [];
    this.isEdit = existing.length > 0;
    this.autoRenew = this.student.auto_renew ?? true;
    if (this.isEdit) {
      this.scheduleSlots = existing.map(
        s => ({weekday: s.weekday, start_time: s.start_time, tutor_id: s.tutor_id ?? null,
               length_min: this.slotLength(s)}));
      // A package change applied without its own schedule keeps the old
      // slots: pad with blank rows up to the package's sessions per week so
      // the missing day can be added here. Extra rows are left for review.
      if (this.def && this.scheduleSlots.length < this.def.sessionsPerWeek) {
        this.seedScheduleSlots();
      }
    } else {
      this.startDate = new Date();
      this.seedScheduleSlots();
    }
  }

  /**
   * Loads the per-slot tutor choices (active tutors), then individually
   * fetches any slot tutor no longer in that list (former staff) so an
   * existing override still renders and stays selectable.
   */
  private loadTutorOptions(): void {
    this.contactService.getStaff().pipe(
      catchError(() => of([] as Contact[])),
    ).subscribe(contacts => {
      this.tutorOptions = contacts.filter(c =>
        c.status === StaffStatus.ACTIVE_STAFF
        && c.service === Service.HIRING
        && c.is_tutor !== false);
      this.staffById = new Map(this.tutorOptions.map(c => [c.id!, c]));
      const slots = this.pendingMode
        ? this.change?.schedule ?? []
        : this.student.schedule ?? [];
      const missing = [...new Set(slots.map(s => s.tutor_id).filter(
        (id): id is string => !!id && !this.staffById.has(id)))];
      for (const id of missing) {
        this.contactService.getContact(id).pipe(
          catchError(() => of([] as Contact[])),
        ).subscribe(found => {
          if (found[0]) {
            this.staffById.set(id, found[0]);
            this.tutorOptions = [...this.tutorOptions, found[0]];
          }
        });
      }
    });
  }

  /** The pending-mode header line, e.g. '→ Achieve from Sep 1'. */
  get pendingNote(): string | null {
    return pendingChangeNote(this.change);
  }

  /** The package name governing this dialog's slot rules. */
  get packageLabel(): string {
    return (this.pendingMode ? this.change?.package : this.student.package) || '';
  }

  /**
   * A stored slot's length in minutes, or null when it matches the package
   * default (so unchanged slots keep following a later default change).
   */
  private slotLength(slot: ScheduleSlot): number | null {
    if (!this.isCustomPackage || !slot.start_time || !slot.end_time) {
      return null;
    }
    const minutes = this.scheduleService.timeStringToMinutes(slot.end_time)
      - this.scheduleService.timeStringToMinutes(slot.start_time);
    return minutes > 0 && minutes !== this.def?.sessionLengthMin ? minutes : null;
  }

  /** Reseeds blank slot rows to match the package's sessions/week (create mode). */
  private seedScheduleSlots(): void {
    const target = this.def ? this.def.sessionsPerWeek : 0;
    const next: ScheduleSlotInput[] = [];
    for (let i = 0; i < target; i++) {
      next.push(this.scheduleSlots[i]
        ?? {weekday: null, start_time: '', tutor_id: null, length_min: null});
    }
    this.scheduleSlots = next;
  }

  cancel(): void {
    this.dialogRef.close();
  }

  save(): void {
    this.hasError = false;
    if (!this.def) {
      this.fail(`${this.student.name}'s package isn't configured. Set its values on the student first.`);
      return;
    }
    if (!this.tutor) {
      this.fail('Assign a tutor to this student before setting up a schedule.');
      return;
    }
    if (!this.pendingMode && !this.isEdit && !this.startDate) {
      this.fail('Please choose a start date.');
      return;
    }
    if (this.scheduleSlots.length !== this.def.sessionsPerWeek) {
      this.fail(`${this.packageLabel} requires ${this.def.sessionsPerWeek} session(s) per week.`);
      return;
    }
    if (this.scheduleSlots.some(s => !s.weekday || !s.start_time)) {
      this.fail('Please choose a day and start time for every session.');
      return;
    }
    if (this.scheduleSlots.some(s => this.runsPastMidnight(s.start_time, this.lengthOf(s.length_min)))) {
      this.fail(PAST_MIDNIGHT_MESSAGE);
      return;
    }

    const firstWeek = this.firstWeekSessions();
    if (typeof firstWeek === 'string') {
      this.fail(firstWeek);
      return;
    }

    // The override key is OMITTED when null: dynamoose rejects a nested
    // null (buildStudentAttributes strips nulls at the top level only).
    // CUSTOM packages may give each slot its own length; fixed packages
    // always use the package's length.
    const slots: ScheduleSlot[] = this.scheduleSlots.map(s => ({
      weekday: s.weekday as Weekday,
      start_time: s.start_time,
      end_time: this.scheduleService.addMinutesToTime(s.start_time, this.lengthOf(s.length_min)),
      ...(s.tutor_id ? {tutor_id: s.tutor_id} : {}),
    }));

    // Validate occurrences against each EFFECTIVE tutor's availability
    // (warn-and-override for admins). Pending mode anchors at the effective
    // date so the checked occurrences fall in the schedule's start month.
    if (!this.availabilityOverridden) {
      const anchor = this.pendingMode
        ? this.effectiveAnchor()
        : this.isEdit ? new Date() : this.startDate!;
      const groups = groupSlotsByEffectiveTutor(
        slots, {...this.student, assigned_tutor_id: this.tutor.id});
      const perTutor: {name: string; count: number}[] = [];
      for (const [tutorId, groupSlots] of groups) {
        const contact = tutorId === this.tutor.id
          ? this.tutor
          : this.staffById.get(tutorId);
        const failures = this.scheduleService.findAvailabilityFailures(
          contact,
          this.scheduleService.buildOccurrences(groupSlots, anchor),
        );
        if (failures.length > 0) {
          perTutor.push({
            name: contact?.first_name ?? 'this tutor',
            count: failures.length,
          });
        }
      }
      if (perTutor.length > 0) {
        const message = perTutor
          .map(f => `${f.count} session(s) fall outside ${f.name}'s availability`)
          .join('; ');
        this.availabilityTutorName = perTutor.map(f => f.name).join(', ');
        this.availabilityFailCount = perTutor.reduce((sum, f) => sum + f.count, 0);
        this.availabilityMessage = message;
        if (this.authService.isAdmin()) {
          this.showAvailabilityConfirm = true;
          return;
        }
        this.fail(`${message}.`);
        return;
      }
    }

    this.persist(slots, firstWeek);
  }

  /** The effective date as a local Date (component parse — never new Date(string)). */
  private effectiveAnchor(): Date {
    return this.parseDateKey(this.change?.effective) ?? new Date();
  }

  /** 'YYYY-MM-DD' → local Date, or undefined when malformed. */
  private parseDateKey(key?: string): Date | undefined {
    const [y, m, d] = (key ?? '').split('-').map(Number);
    if (!y || !m || !d) {
      return undefined;
    }
    return new Date(y, m - 1, d);
  }

  /** The start of the NEXT scheduled change after the one being edited (its window end). */
  private nextChangeAnchor(): Date | undefined {
    const later = pendingChangesOf(this.student)
      .map(c => c.effective)
      .filter(e => e > (this.data.pendingEffective ?? ''))
      .sort()[0];
    return this.parseDateKey(later);
  }

  /**
   * Saves only when nothing booked overlaps the new schedule. The check runs
   * BEFORE the save, because an edit deletes the sessions it replaces first:
   * a refusal after the deletes would leave the student with no sessions.
   */
  private persist(slots: ScheduleSlot[], firstWeek: FirstWeekSession[] = []): void {
    this.saving = true;
    const replaces = this.pendingMode ? 'tutoring' : this.isEdit ? 'series' : 'none';
    this.scheduleService
      .findScheduleClash(this.student, this.tutor!, slots, firstWeek, this.clashWindow(), replaces, this.staffById)
      .pipe(
        catchError(() => {
          this.saving = false;
          this.fail('The schedule could not be checked for overlapping sessions. Please try again.');
          return EMPTY;
        }),
      )
      .subscribe(clash => {
        if (clash) {
          this.saving = false;
          this.fail(clash);
          return;
        }
        this.write(slots, firstWeek);
      });
  }

  /**
   * The dates the schedule being saved applies to: a pending change's own
   * window, otherwise from today (an edit) or the chosen start (a new
   * schedule) up to the next scheduled change.
   */
  private clashWindow(): {from: Date; to?: Date} {
    const now = new Date();
    if (this.pendingMode) {
      const anchor = this.effectiveAnchor();
      return {from: anchor > now ? anchor : now, to: this.nextChangeAnchor()};
    }
    const from = this.isEdit || !this.startDate ? now : this.startDate;
    const fromKey = localDateKey(from);
    const next = pendingChangesOf(this.student)
      .map(c => c.effective)
      .filter(e => !!e && e > fromKey)
      .sort()[0];
    return {from, to: this.parseDateKey(next)};
  }

  private write(slots: ScheduleSlot[], firstWeek: FirstWeekSession[]): void {
    if (this.pendingMode) {
      // Only this change's slots change — no live-schedule fields. The whole
      // list is rewritten (the backend replaces it and drops any legacy
      // single-change scalars still on the record). Sessions the horizon job
      // already generated for this change's months are dropped first and
      // regenerated from the new slots by the fill afterwards.
      const pendingChanges = withPendingSchedule(
        pendingChangesOf(this.student), this.data.pendingEffective!, slots);
      const updated: Student = {...this.student, pending_changes: pendingChanges};
      const window = {from: this.effectiveAnchor(), to: this.nextChangeAnchor()};
      // Refill from the change's own first day (today when it has begun):
      // the app generates none of a pending change's sessions itself.
      const now = new Date();
      const fillFrom = window.from > now ? window.from : now;
      this.scheduleService
        .deleteFuturePendingSessions(this.student.id!, now, window)
        .pipe(
          switchMap(() => this.studentService.updateStudent(updated)),
          switchMap(() => this.scheduleService.fillAhead(updated, fillFrom)),
          catchError(() => {
            this.saving = false;
            this.fail('Saving the pending schedule failed.');
            return EMPTY;
          }),
        )
        .subscribe(() => {
          this.saving = false;
          this.dialogRef.close(updated);
        });
      return;
    }
    const tutor = this.tutor!;
    const request$ = this.isEdit
      ? this.scheduleService.updateSchedule(this.student, tutor, slots, this.autoRenew, this.staffById)
      : this.scheduleService.createSchedule(
          this.student, tutor, slots, this.startDate!, this.autoRenew, this.staffById, firstWeek);
    request$
      .pipe(
        catchError(error => {
          this.saving = false;
          this.fail(messageOf(error, this.isEdit ? 'Updating the schedule failed.' : 'Creating the schedule failed.'));
          return EMPTY;
        }),
      )
      .subscribe(updated => {
        this.saving = false;
        this.dialogRef.close(updated);
      });
  }

  confirmAvailabilityOverride(): void {
    this.showAvailabilityConfirm = false;
    this.availabilityOverridden = true;
    this.save();
  }

  cancelAvailabilityOverride(): void {
    this.showAvailabilityConfirm = false;
    this.availabilityOverridden = false;
  }

  requestDelete(): void {
    this.showDeleteConfirm = true;
  }

  cancelDelete(): void {
    this.showDeleteConfirm = false;
  }

  confirmDelete(): void {
    this.showDeleteConfirm = false;
    this.saving = true;
    this.scheduleService
      .deleteSchedule(this.student)
      .pipe(
        catchError(() => {
          this.saving = false;
          this.fail('Deleting the schedule failed.');
          return EMPTY;
        }),
      )
      .subscribe(cleared => {
        this.saving = false;
        this.dialogRef.close(cleared);
      });
  }

  /** A weekly slot's length: its own on a CUSTOM package, else the package's. */
  private lengthOf(own: number | null | undefined): number {
    return (this.isCustomPackage ? own : null) ?? this.def!.sessionLengthMin;
  }

  /**
   * True when a lesson starting at `start` ('HH:mm') would reach midnight: a
   * slot's end is a time of the SAME day, so it must stay before 12:00 AM.
   */
  private runsPastMidnight(start: string, lengthMin: number): boolean {
    return this.scheduleService.timeStringToMinutes(start) + lengthMin >= 24 * 60;
  }

  private fail(message: string): void {
    this.errorMessage = message;
    this.hasError = true;
  }

  private buildTimeOptions(): {value: string; label: string}[] {
    const options: {value: string; label: string}[] = [];
    for (let minutes = 6 * 60; minutes <= LATEST_START_MIN; minutes += 15) {
      const h24 = Math.floor(minutes / 60);
      const m = minutes % 60;
      const value = `${h24.toString().padStart(2, '0')}:${m.toString().padStart(2, '0')}`;
      const period = h24 < 12 ? 'AM' : 'PM';
      const h12 = h24 % 12 === 0 ? 12 : h24 % 12;
      options.push({value, label: `${h12}:${m.toString().padStart(2, '0')} ${period}`});
    }
    return options;
  }
}
