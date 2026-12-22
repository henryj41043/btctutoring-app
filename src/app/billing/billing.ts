import {DestroyRef, ChangeDetectionStrategy, ChangeDetectorRef, Component, inject, OnInit, ViewChild} from '@angular/core';
import {Router} from '@angular/router';
import {takeUntilDestroyed} from '@angular/core/rxjs-interop';
import jsPDF from 'jspdf';
import autoTable, {RowInput, Styles} from 'jspdf-autotable';
import {MatButtonModule} from '@angular/material/button';
import {MatCardModule} from '@angular/material/card';
import {MatIconModule} from '@angular/material/icon';
import {MatTableDataSource, MatTableModule} from '@angular/material/table';
import {MatSort, MatSortModule} from '@angular/material/sort';
import {MatPaginator, MatPaginatorModule} from '@angular/material/paginator';
import {MatDatepicker, MatDatepickerModule} from '@angular/material/datepicker';
import {MatFormFieldModule} from '@angular/material/form-field';
import {MatInputModule} from '@angular/material/input';
import {MatCheckboxModule} from '@angular/material/checkbox';
import {MatTooltipModule} from '@angular/material/tooltip';
import {provideNativeDateAdapter} from '@angular/material/core';
import {MatProgressSpinnerModule} from '@angular/material/progress-spinner';
import {MatDialog} from '@angular/material/dialog';
import {BillingOverrideDialog, BillingOverrideDialogData, BillingOverrideResult} from '../billing-override-dialog/billing-override-dialog';
import {FormsModule} from '@angular/forms';
import {AuthService} from '../services/auth.service';
import {BillingService} from '../services/billing.service';
import {NoteService} from '../services/note.service';
import {ScholarshipService} from '../services/scholarship.service';
import {ScholarshipRecord} from '../models/scholarship-record.model';
import {Note} from '../models/note.model';
import {BillingRecord} from '../models/billing-record.model';
import {BillingEntry} from '../models/billing-entry.model';
import {CurrencyPipe, DatePipe} from '@angular/common';
import {catchError, EMPTY, forkJoin, of} from 'rxjs';
import {BillingCycle} from '../enums/billing-cycle.enum';
import {round2} from '../utils/package-config';
import {TableStateStore} from '../utils/table-state';
import {StatementLine} from '../models/statement.model';
import {cycleLabel, duesTotal, formatMoney, lineLabels, linePeriod, lineSessions, lineSummary, shortDate, toBillingEntry} from '../utils/statement-view';
import {EntryDue, EntryPart} from '../models/billing-entry.model';
import {splitSummary} from '../utils/billing-share';
import {monthKeyOf} from '../utils/month-key';
import {requestedDateText, scholarshipSummary} from '../utils/scholarship-view';

/** The month picker shows and announces a month, never a day. */
const MONTH_FORMATS = {
  parse: {dateInput: null},
  display: {
    dateInput: {year: 'numeric', month: 'long'},
    monthYearLabel: {year: 'numeric', month: 'short'},
    dateA11yLabel: {year: 'numeric', month: 'long'},
    monthYearA11yLabel: {year: 'numeric', month: 'long'},
  },
};

@Component({
  selector: 'app-billing',
  providers: [provideNativeDateAdapter(MONTH_FORMATS)],
  imports: [
    MatButtonModule,
    MatCardModule,
    MatIconModule,
    MatTableModule,
    MatSortModule,
    MatPaginatorModule,
    MatDatepickerModule,
    MatFormFieldModule,
    MatInputModule,
    MatCheckboxModule,
    MatTooltipModule,
    MatProgressSpinnerModule,
    FormsModule,
    DatePipe,
    CurrencyPipe,
  ],
  templateUrl: './billing.html',
  styleUrl: './billing.scss',
  changeDetection: ChangeDetectionStrategy.OnPush
})
export class Billing implements OnInit {
  protected authService: AuthService = inject(AuthService);
  private billingService: BillingService = inject(BillingService);
  private noteService: NoteService = inject(NoteService);
  private scholarshipService: ScholarshipService = inject(ScholarshipService);
  private cdr: ChangeDetectorRef = inject(ChangeDetectorRef);
  private router: Router = inject(Router);
  private dialog: MatDialog = inject(MatDialog);
  // Cancels in-flight HTTP work when the user navigates away.
  private destroyRef: DestroyRef = inject(DestroyRef);

  // Restores the admin's place (page/sort/filters) after navigating away.
  private readonly viewState = new TableStateStore('btc-billing-view');
  @ViewChild(MatSort) set matSort(sort: MatSort) {
    if (sort) {
      this.viewState.attachSort(sort);
      this.dataSource.sort = sort;
    }
  }
  @ViewChild(MatPaginator) set matPaginator(paginator: MatPaginator) {
    if (paginator) {
      this.viewState.attachPaginator(paginator);
      this.dataSource.paginator = paginator;
    }
  }

  protected billingColumns: string[] = [
    'expand', 'name', 'packages', 'cycle', 'dues', 'discount', 'total', 'paid',
  ];
  protected dataSource = new MatTableDataSource<BillingEntry>([]);
  protected selectedDate: Date = new Date();
  protected loading: boolean = true;
  /** True when the statements could not be loaded — shown loudly. */
  protected hasError: boolean = false;
  /** Contact ids of the rows whose breakdown is open. */
  private expanded = new Set<string>();
  protected readonly detailColumns: string[] = ['detail'];
  protected readonly requestedDateText = requestedDateText;
  /** First-of-month for the selected billing month, used for the header. */
  protected monthStart: Date = new Date();

  ngOnInit(): void {
    const savedDate = this.viewState.load().extra?.['selectedDate'];
    if (typeof savedDate === 'string' && !isNaN(Date.parse(savedDate))) {
      this.selectedDate = new Date(savedDate);
    }
    this.loadBilling(this.selectedDate);
  }

  /** Billing is per month: whatever day arrives, the month is what's selected. */
  onDateChange(date: Date | null): void {
    if (date) {
      this.selectedDate = new Date(date.getFullYear(), date.getMonth(), 1);
      this.viewState.patch({extra: {selectedDate: this.selectedDate.toISOString()}});
      this.loadBilling(this.selectedDate);
    }
  }

  /** The picker stops at the month view: choosing a month selects it and closes. */
  onMonthSelected(date: Date, picker: Pick<MatDatepicker<Date>, 'close'>): void {
    picker.close();
    this.onDateChange(date);
  }

  /** Steps to the previous (-1) or next (+1) month. */
  shiftMonth(delta: number): void {
    this.onDateChange(new Date(this.monthStart.getFullYear(), this.monthStart.getMonth() + delta, 1));
  }

  /** 'Monthly', 'Semi-monthly' or 'Weekly (Fri)'. */
  protected cycleLabel(entry: BillingEntry): string {
    return cycleLabel(entry.cycle, entry.dues ?? []);
  }

  /**
   * Loads the month. `quiet` re-reads it in place (no spinner, the open rows
   * and the page kept) after a change the service has to recalculate.
   */
  private loadBilling(date: Date, quiet: boolean = false): void {
    this.monthStart = new Date(date.getFullYear(), date.getMonth(), 1);
    this.hasError = false;
    if (!quiet) {
      this.loading = true;
      this.expanded.clear();
      this.dataSource.data = [];
    }
    this.cdr.markForCheck();

    if (!this.authService.isAdmin()) {
      this.finishLoading([]);
      return;
    }

    // The service calculates every amount; a failure is shown loudly rather
    // than as an empty (and misleading) month.
    const month = monthKeyOf(date);
    forkJoin({
      statements: this.billingService.getStatements(month),
      // Only a marker on the row: a failed read must never take Billing down.
      scholarships: this.scholarshipService.getScholarshipRecordsByMonth(month).pipe(
        catchError(error => { console.log(error); return of([] as ScholarshipRecord[]); }),
      ),
    }).pipe(
      catchError(() => {
        this.hasError = true;
        this.finishLoading([]);
        return EMPTY;
      }),
      takeUntilDestroyed(this.destroyRef),
    ).subscribe(({statements, scholarships}) => {
      const byContact = new Map(
        (scholarships ?? []).filter(record => !!record.contact_id).map(record => [record.contact_id!, record]));
      this.finishLoading((statements ?? []).map(statement => {
        const entry = toBillingEntry(statement);
        const scholarship = byContact.get(entry.contact_id ?? '');
        return scholarship ? {...entry, scholarship} : entry;
      }));
    });
  }

  /** Opens or closes a row's breakdown; never also navigates to the contact. */
  toggleExpanded(entry: BillingEntry, event: Event): void {
    event.stopPropagation();
    if (!entry.contact_id) return;
    if (this.expanded.has(entry.contact_id)) {
      this.expanded.delete(entry.contact_id);
    } else {
      this.expanded.add(entry.contact_id);
    }
  }

  /** True when the shown month has closed: its amounts no longer recalculate. */
  protected get monthClosed(): boolean {
    return this.dataSource.data.some(e => !!e.statement?.frozen_at);
  }

  /** e.g. 'Oct 1, 2026': when the shown month was closed. */
  protected get closedOn(): string {
    const stamp = this.dataSource.data.find(e => !!e.statement?.frozen_at)?.statement?.frozen_at;
    return stamp
      ? new Date(stamp).toLocaleDateString('en-US', {month: 'short', day: 'numeric', year: 'numeric'})
      : '';
  }

  protected isExpanded(entry: BillingEntry): boolean {
    return !!entry.contact_id && this.expanded.has(entry.contact_id);
  }

  protected linePeriod(line: StatementLine, month?: string): string { return linePeriod(line, month); }
  protected lineSessions(line: StatementLine): string { return lineSessions(line); }
  protected lineLabels(line: StatementLine): string[] { return lineLabels(line); }

  /** True when a due's amount is an admin override rather than derived. */
  protected isOverridden(due: EntryDue): boolean {
    return due.override != null;
  }

  /** Tooltip for an overridden cell: what the package math would have charged. */
  protected overrideTooltip(due: EntryDue): string {
    return `Overridden — calculated amount ${due.derived == null ? '—' : this.formatMoney(due.derived)}`;
  }

  /** 'Due 1st — July 2026' for a monthly half; 'Due Oct 9, 2026' for a weekly date. */
  private dueLabel(due: EntryDue): string {
    if (due.label === '1st' || due.label === '15th') {
      return `Due ${due.label} — ${this.monthStart.toLocaleDateString('en-US', {month: 'long', year: 'numeric'})}`;
    }
    return `Due ${this.formatPeriod(due.period_start)}`;
  }

  /** Opens the per-due override editor; persists the result and patches the row. */
  openOverrideDialog(entry: BillingEntry, due: EntryDue, event: Event): void {
    // Icon-button action — never also navigate to the contact.
    event.stopPropagation();
    if (!entry.contact_id) return;
    const period = due.period_start;
    const data: BillingOverrideDialogData = {
      contactName: entry.name ?? '',
      periodLabel: this.dueLabel(due),
      derived: due.derived ?? null,
      current: due.override ?? null,
    };
    const ref = this.dialog.open<BillingOverrideDialog, BillingOverrideDialogData, BillingOverrideResult | undefined>(
      BillingOverrideDialog, {data, width: '420px'},
    );
    ref.afterClosed().subscribe(result => {
      if (!result) return;
      this.billingService.setAmountOverride({
        contact_id: entry.contact_id!,
        period_start: period,
        cycle: entry.cycle ?? BillingCycle.MONTHLY,
        amount_override: result.amount_override,
      }).pipe(
        catchError(error => { console.log(error); return EMPTY; }),
      ).subscribe(() => {
        if (due.parts) {
          // Every parent's part follows the new amount; only the service divides.
          this.loadBilling(this.monthStart, true);
          return;
        }
        this.applyOverride(entry, due, result.amount_override);
        this.cdr.markForCheck();
      });
    });
  }

  /** Patches a row's effective due and total after an override is saved or cleared. */
  private applyOverride(entry: BillingEntry, due: EntryDue, override: number | null): void {
    due.override = override;
    due.amount = override ?? due.derived ?? null;
    entry.total = duesTotal(entry.dues ?? [due]);
    // A fresh array reference so the OnPush table re-renders the footer totals.
    this.dataSource.data = [...this.dataSource.data];
  }

  private finishLoading(entries: BillingEntry[]): void {
    this.dataSource.data = entries;
    this.loading = false;
    this.cdr.markForCheck();
  }

  /** Row click: jump to the family's contact page. */
  openContact(entry: BillingEntry): void {
    if (entry.contact_id) {
      void this.router.navigate(['/contacts', entry.contact_id]);
    }
  }

  /**
   * Persists a paid/unpaid toggle for one due of a contact's billing month.
   * On a divided due `part` is whose box it was: the main parent's payment is
   * the family's own record, an extra parent's is a record of their own.
   */
  togglePaid(entry: BillingEntry, due: EntryDue, checked: boolean, part?: EntryPart): void {
    const period = due.period_start;
    const amount = part ? part.amount : due.amount ?? 0;
    const override = due.override;
    const extra = !!part && !part.primary;
    const record: BillingRecord = {
      contact_id: entry.contact_id,
      ...(extra ? {payer_id: part.contact_id} : {}),
      period_start: period,
      cycle: entry.cycle,
      amount,
      paid: checked,
      paid_date: checked ? new Date().toISOString() : undefined,
      // The upsert replaces the whole record — carry the override we loaded.
      // It belongs to the family's record; the service refuses it on an extra parent's.
      ...(!extra && override != null ? {amount_override: override} : {}),
    };
    this.billingService.upsertBillingRecord(record).pipe(
      catchError(error => { console.log(error); return EMPTY; }),
    ).subscribe(() => {
      if (part) part.paid = checked;
      if (!extra) due.paid = checked;
      if (checked) {
        // Client request: marking paid files a note on the family's contact
        // page. Best-effort — a note failure never blocks the paid toggle.
        this.writePaymentNote(entry, amount, period, part?.name);
      }
      this.cdr.markForCheck();
    });
  }

  /** 'YYYY-MM-DD' period key rendered as e.g. 'Aug 1, 2026' (local wall date). */
  private formatPeriod(period: string): string {
    const [y, m, d] = period.split('-').map(Number);
    return new Date(y, m - 1, d).toLocaleDateString('en-US', {
      month: 'short', day: 'numeric', year: 'numeric',
    });
  }

  /** `payer` names who paid when the bill is divided. */
  private writePaymentNote(entry: BillingEntry, amount: number, period: string, payer?: string): void {
    const note: Note = {
      message: `Payment received${payer ? ` from ${payer}` : ''}: ${this.formatMoney(amount)} for ${this.formatPeriod(period)}`
        + (entry.packages ? ` (${entry.packages})` : ''),
      date_time: new Date().toISOString(),
      author: this.authService.contact().first_name,
      author_id: this.authService.contact().id,
      recipient: entry.name,
      recipient_id: entry.contact_id,
      type: '',
    };
    this.noteService.createNote(note).pipe(
      catchError(error => { console.log(error); return EMPTY; }),
    ).subscribe();
  }

  private formatMoney(value: number | undefined | null): string {
    return formatMoney(value);
  }

  /** Sum of the Total column across all rows (there is no filtering, so this
   *  is the full month regardless of the paginator page). */
  protected get grandTotal(): number {
    return round2(this.dataSource.data.reduce((sum, e) => sum + (e.total ?? 0), 0));
  }

  /** What is due on the 1st, the 15th and on weekly dates across all rows, re-rounded. */
  protected get grandDues(): {first: number; fifteenth: number; weekly: number} {
    const sums = {first: 0, fifteenth: 0, weekly: 0};
    for (const entry of this.dataSource.data) {
      for (const due of entry.dues ?? []) {
        const key = due.label === '1st' ? 'first' : due.label === '15th' ? 'fifteenth' : 'weekly';
        sums[key] += due.amount ?? 0;
      }
    }
    return {first: round2(sums.first), fifteenth: round2(sums.fifteenth), weekly: round2(sums.weekly)};
  }

  /** '1st $525.00 · 15th $163.00 · weekly $420.92', leaving out what is zero. */
  protected get grandDuesText(): string {
    const sums = this.grandDues;
    return ([['1st', sums.first], ['15th', sums.fifteenth], ['weekly', sums.weekly]] as [string, number][])
      .filter(([, amount]) => amount > 0)
      .map(([label, amount]) => `${label} ${this.formatMoney(amount)}`)
      .join(' · ');
  }

  /** A due's amount for the PDF: '—', 'No charge', '$x.xx' or '$x.xx*' when overridden. */
  private pdfDueAmount(due: EntryDue): string {
    if (due.amount == null) return '—';
    if (!this.isOverridden(due)) return this.formatMoney(due.amount);
    return due.amount === 0 ? 'No charge' : `${this.formatMoney(due.amount)}*`;
  }

  /**
   * The PDF's Due cell: one line per due, e.g. 'Jul 1 $362.00' / 'Oct 9 $105.23*',
   * and under a divided due one indented line per parent.
   */
  private pdfDues(entry: BillingEntry): string {
    const dues = entry.dues ?? [];
    if (dues.length === 0) return '—';
    return dues.flatMap(due => [
      `${shortDate(due.period_start)} ${this.pdfDueAmount(due)}`,
      ...(due.parts ?? []).map(part => `   ${part.name} ${this.formatMoney(part.amount)}`),
    ]).join('\n');
  }

  /** Who pays what of the family's bill ('' when it is not divided). */
  protected splitSummary(entry: BillingEntry): string {
    return splitSummary(entry.statement);
  }

  /** One muted line under a family whose bill is divided between its parents. */
  private pdfSplitRow(entry: BillingEntry): RowInput[] {
    const summary = this.splitSummary(entry);
    return summary ? [this.pdfMutedRow(`Bill divided: ${summary}`)] : [];
  }

  private pdfMutedRow(text: string): RowInput {
    const styles: Partial<Styles> = {fontSize: 8, textColor: 90, fontStyle: 'italic'};
    return [{content: `    ${text}`, colSpan: 6, styles}];
  }


  private pdfDiscount(entry: BillingEntry): string {
    if (!entry.discount) return '—';
    const amount = `-${this.formatMoney(entry.discount)}`;
    return entry.discount_percent ? `${amount} (${entry.discount_percent}%)` : amount;
  }

  /**
   * The breakdown rows under a family whose month is unusual (prorated,
   * changed, custom-priced or discounted); an ordinary full month needs none.
   */
  private pdfDetailRows(entry: BillingEntry): RowInput[] {
    const statement = entry.statement;
    if (!statement || (entry.labels ?? []).length === 0) return [];
    const styles: Partial<Styles> = {fontSize: 8, textColor: 90, fontStyle: 'italic'};
    const row = (text: string, amount: number): RowInput => [
      {content: `    ${text}`, colSpan: 5, styles},
      {content: this.formatMoney(amount), styles},
    ];
    const rows = statement.lines.map(line => {
      const labels = lineLabels(line);
      return row(`${lineSummary(line, statement.month)}${labels.length ? ` [${labels.join(', ')}]` : ''}`, line.net);
    });
    if (statement.sibling_discount_amount > 0) {
      rows.push(row(`Sibling discount ${statement.sibling_discount_percent}%`, -statement.sibling_discount_amount));
    }
    if (statement.group_fee > 0) {
      rows.push(row(`BTC & Me fee (${statement.group_students.join(', ')})`, statement.group_fee));
    }
    return rows;
  }

  /** One muted line under a family that has a scholarship record this month. */
  private pdfScholarshipRow(entry: BillingEntry): RowInput[] {
    return entry.scholarship ? [this.pdfMutedRow(scholarshipSummary(entry.scholarship))] : [];
  }

  exportPDF(): void {
    const monthStr = this.monthStart.toLocaleDateString('en-US', { month: 'long', year: 'numeric' });
    const doc = new jsPDF();

    doc.setFontSize(16);
    doc.setFont('helvetica', 'bold');
    doc.text('Beyond the Chalkboard Tutoring', 14, 16);
    doc.setFontSize(10);
    doc.setFont('helvetica', 'normal');
    doc.setTextColor(100);
    doc.text(this.monthClosed ? `Billing: ${monthStr} (closed ${this.closedOn})` : `Billing: ${monthStr}`, 14, 23);
    if (this.dataSource.data.some(e => (e.dues ?? []).some(due => this.isOverridden(due)))) {
      doc.text('* manually overridden amount', 120, 23);
    }
    doc.setTextColor(0);

    autoTable(doc, {
      startY: 28,
      head: [['Contact', 'Students', 'Cycle', 'Due', 'Discount', 'Total']],
      body: this.dataSource.data.flatMap((e): RowInput[] => [
        [
          e.name ?? '',
          e.packages ?? '',
          this.cycleLabel(e),
          this.pdfDues(e),
          this.pdfDiscount(e),
          this.formatMoney(e.total),
        ],
        ...this.pdfDetailRows(e),
        ...this.pdfSplitRow(e),
        ...this.pdfScholarshipRow(e),
      ]),
      foot: [[
        'Grand Total', '', '', this.grandDuesText, '', this.formatMoney(this.grandTotal),
      ]],
      showFoot: 'lastPage',
      styles: { fontSize: 9 },
      headStyles: { fillColor: [17, 138, 178] },
      footStyles: { fillColor: [17, 138, 178] },
    });

    doc.save(`billing-${monthStr.replace(' ', '-')}.pdf`);
  }
}
