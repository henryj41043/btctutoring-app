import { TestBed } from '@angular/core/testing';
import { Router } from '@angular/router';
import { MatDialog } from '@angular/material/dialog';
import { provideNoopAnimations } from '@angular/platform-browser/animations';
import { of, throwError } from 'rxjs';
import jsPDF from 'jspdf';
import autoTable from 'jspdf-autotable';
import { Billing } from './billing';
import { AuthService } from '../services/auth.service';
import { BillingService } from '../services/billing.service';
import { NoteService } from '../services/note.service';
import { ScholarshipService } from '../services/scholarship.service';
import { BillingRecord } from '../models/billing-record.model';
import { BillingEntry, EntryDue, EntryPart } from '../models/billing-entry.model';
import { BillingCycle } from '../enums/billing-cycle.enum';
import { dividedStatement, semiStatement, splitMonthlyStatement, statement, statementDue, statementLine } from '../../testing/statement.fixture';

jest.mock('jspdf', () => ({
  __esModule: true,
  default: jest.fn(() => ({
    setFontSize: jest.fn(),
    setFont: jest.fn(),
    text: jest.fn(),
    setTextColor: jest.fn(),
    save: jest.fn(),
  })),
}));
jest.mock('jspdf-autotable', () => ({ __esModule: true, default: jest.fn() }));

const click = (): Event => ({ stopPropagation: jest.fn() }) as unknown as Event;
const due = (over: Partial<EntryDue> = {}): EntryDue => ({
  period_start: '2026-07-01', label: '1st', derived: 362, override: null, amount: 362, paid: false, ...over,
});

describe('Billing', () => {
  let isAdmin: boolean;
  const billingService = {
    getStatements: jest.fn(),
    upsertBillingRecord: jest.fn(),
    setAmountOverride: jest.fn(),
  };
  let dialogResult: unknown;
  const dialog = { open: jest.fn(() => ({ afterClosed: () => of(dialogResult) })) };
  const noteService = { createNote: jest.fn() };
  const scholarshipService = { getScholarshipRecordsByMonth: jest.fn() };
  const authService = {
    isAdmin: () => isAdmin,
    contact: () => ({ id: 'c-admin', first_name: 'Ann' }),
  };
  const router = { navigate: jest.fn() };

  const providers = [
    { provide: AuthService, useValue: authService },
    { provide: BillingService, useValue: billingService },
    { provide: NoteService, useValue: noteService },
    { provide: ScholarshipService, useValue: scholarshipService },
    { provide: Router, useValue: router },
  ];

  const build = (): Billing => {
    TestBed.resetTestingModule();
    TestBed.configureTestingModule({
      imports: [Billing],
      providers: [...providers, { provide: MatDialog, useValue: dialog }],
    });
    const c = TestBed.createComponent(Billing).componentInstance;
    c.selectedDate = new Date(2026, 6, 10); // July 2026
    return c;
  };

  const loaded = (): { c: Billing; entry: BillingEntry } => {
    const c = build();
    c.ngOnInit();
    return { c, entry: (c as any).dataSource.data[0] as BillingEntry };
  };

  beforeEach(() => {
    sessionStorage.clear();
    isAdmin = true;
    jest.clearAllMocks();
    jest.spyOn(console, 'log').mockImplementation(() => undefined);
    billingService.getStatements.mockReturnValue(of([statement()]));
    scholarshipService.getScholarshipRecordsByMonth.mockReturnValue(of([]));
    billingService.setAmountOverride.mockReturnValue(of({ id: 'c-1#2026-07-01' }));
    billingService.upsertBillingRecord.mockReturnValue(of({ id: 'x' }));
    noteService.createNote.mockReturnValue(of({ id: 'n-1' }));
    dialogResult = undefined;
  });

  describe('month selection', () => {
    it('restores the saved month and ignores corrupt saved dates', () => {
      sessionStorage.setItem('btc-billing-view',
        JSON.stringify({ extra: { selectedDate: new Date(2026, 2, 10).toISOString() } }));
      const c1 = build();
      c1.ngOnInit();
      expect((c1 as any).selectedDate.getMonth()).toBe(2); // March restored
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-03');

      sessionStorage.setItem('btc-billing-view', JSON.stringify({ extra: { selectedDate: 'not-a-date' } }));
      const c2 = build();
      c2.ngOnInit();
      expect((c2 as any).selectedDate.getMonth()).toBe(6); // untouched

      sessionStorage.setItem('btc-billing-view', JSON.stringify({ extra: { selectedDate: 5 } }));
      const c3 = build();
      c3.ngOnInit();
      expect((c3 as any).selectedDate.getMonth()).toBe(6);
    });

    it('requests the selected month from the service', () => {
      loaded();
      expect(billingService.getStatements).toHaveBeenCalledWith('2026-07');
      expect(billingService.getStatements).toHaveBeenCalledTimes(1);
    });

    it('pads single-digit months and keeps December in its own year', () => {
      const c = build();
      c.onDateChange(new Date(2026, 0, 20));
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-01');
      c.onDateChange(new Date(2026, 11, 31));
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-12');
    });

    it('the day never matters: any date selects the 1st of its month', () => {
      const c = build();
      c.onDateChange(new Date(2026, 7, 23));
      expect((c as any).selectedDate).toEqual(new Date(2026, 7, 1));
      expect((c as any).monthStart).toEqual(new Date(2026, 7, 1));
      expect(JSON.parse(sessionStorage.getItem('btc-billing-view')!).extra.selectedDate)
        .toBe(new Date(2026, 7, 1).toISOString());
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-08');
    });

    it('ignores a null date', () => {
      const { c } = loaded();
      const before = (c as any).selectedDate;
      c.onDateChange(null);
      expect((c as any).selectedDate).toBe(before);
      expect(billingService.getStatements).toHaveBeenCalledTimes(1);
    });

    it('choosing a month in the picker closes it and loads that month', () => {
      const c = build();
      const picker = { close: jest.fn() };
      c.onMonthSelected(new Date(2026, 9, 1), picker);
      expect(picker.close).toHaveBeenCalled();
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-10');
    });

    it('steps a month back and forward, across the year boundary', () => {
      const { c } = loaded();
      c.shiftMonth(-1);
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-06');
      c.shiftMonth(1);
      c.shiftMonth(1);
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-08');
      c.onDateChange(new Date(2026, 11, 1));
      c.shiftMonth(1);
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2027-01');
    });
  });

  describe('loading', () => {
    it('shows one row per statement', () => {
      billingService.getStatements.mockReturnValue(of([
        statement(),
        semiStatement({ contact_id: 'c-2', contact_name: 'Sam Roe' }),
      ]));
      const { c, entry } = loaded();
      expect((c as any).dataSource.data).toHaveLength(2);
      expect(entry.name).toBe('Casey Lee');
      expect(entry.packages).toBe('Pat: Succeed');
      expect(entry.dues).toEqual([due()]);
      expect(entry.total).toBe(362);
      expect((c as any).loading).toBe(false);
      expect((c as any).hasError).toBe(false);
    });

    it('shows nothing for non-admins and asks the service for nothing', () => {
      isAdmin = false;
      const { c } = loaded();
      expect((c as any).dataSource.data).toEqual([]);
      expect((c as any).loading).toBe(false);
      expect(billingService.getStatements).not.toHaveBeenCalled();
      expect(scholarshipService.getScholarshipRecordsByMonth).not.toHaveBeenCalled();
    });

    it("marks a family that has a scholarship record for the month", () => {
      billingService.getStatements.mockReturnValue(of([
        statement(),
        semiStatement({ contact_id: 'c-2', contact_name: 'Sam Roe' }),
      ]));
      const record = { contact_id: 'c-2', month: '2026-07', scholarship_state: 'PA' };
      scholarshipService.getScholarshipRecordsByMonth.mockReturnValue(of([
        record,
        { month: '2026-07', scholarship_state: 'no contact' },
        { contact_id: 'c-gone', month: '2026-07' },
      ]));
      const { c } = loaded();
      const month = billingService.getStatements.mock.calls.at(-1)![0];
      expect(scholarshipService.getScholarshipRecordsByMonth).toHaveBeenCalledWith(month);
      const rows = (c as any).dataSource.data as BillingEntry[];
      expect(rows.map(r => r.scholarship)).toEqual([undefined, record]);
      expect(rows[0]).not.toHaveProperty('scholarship');
      expect(rows[1].total).toBe(semiStatement().total);
    });

    it('still shows Billing when the scholarship records cannot be read', () => {
      jest.spyOn(console, 'log').mockImplementation(() => undefined);
      scholarshipService.getScholarshipRecordsByMonth.mockReturnValue(throwError(() => new Error('boom')));
      const { c } = loaded();
      expect((c as any).hasError).toBe(false);
      expect((c as any).dataSource.data).toHaveLength(1);
      expect((c as any).dataSource.data[0].scholarship).toBeUndefined();
    });

    it('tolerates an empty scholarship response', () => {
      scholarshipService.getScholarshipRecordsByMonth.mockReturnValue(of(null));
      const { c } = loaded();
      expect((c as any).dataSource.data).toHaveLength(1);
    });

    it('shows an error loudly when the statements fail to load', () => {
      billingService.getStatements.mockReturnValue(throwError(() => new Error('boom')));
      const { c } = loaded();
      expect((c as any).hasError).toBe(true);
      expect((c as any).loading).toBe(false);
      expect((c as any).dataSource.data).toEqual([]);
    });

    it('clears the error on the next successful load', () => {
      billingService.getStatements.mockReturnValue(throwError(() => new Error('boom')));
      const { c } = loaded();
      billingService.getStatements.mockReturnValue(of([statement()]));
      c.shiftMonth(1);
      expect((c as any).hasError).toBe(false);
      expect((c as any).dataSource.data).toHaveLength(1);
    });

    it('tolerates an empty response body', () => {
      billingService.getStatements.mockReturnValue(of(null));
      const { c } = loaded();
      expect((c as any).dataSource.data).toEqual([]);
      expect((c as any).hasError).toBe(false);
    });
  });

  describe('closed months', () => {
    const FROZEN = '2026-08-01T10:00:00.000Z';

    it('an open month is not marked closed', () => {
      const { c } = loaded();
      expect((c as any).monthClosed).toBe(false);
      expect((c as any).closedOn).toBe('');
    });

    it('a frozen month is marked closed with its date', () => {
      billingService.getStatements.mockReturnValue(of([
        statement(),
        statement({ contact_id: 'c-2', contact_name: 'Sam Roe', frozen_at: FROZEN }),
      ]));
      const { c } = loaded();
      expect((c as any).monthClosed).toBe(true);
      expect((c as any).closedOn).toBe('Aug 1, 2026');
    });

    it('a closed month can still be marked paid and overridden', () => {
      billingService.getStatements.mockReturnValue(of([statement({ frozen_at: FROZEN })]));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), true);
      expect(dueOf(entry).paid).toBe(true);
      dialogResult = { amount_override: 300 };
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(dueOf(entry).amount).toBe(300);
    });

    it('the PDF header says when the month closed', () => {
      billingService.getStatements.mockReturnValue(of([statement({ frozen_at: FROZEN })]));
      const { c } = loaded();
      c.exportPDF();
      const doc = (jsPDF as unknown as jest.Mock).mock.results.at(-1)!.value;
      expect(doc.text).toHaveBeenCalledWith('Billing: July 2026 (closed Aug 1, 2026)', 14, 23);
    });
  });

  it('a row click navigates to the contact page; entries without an id are inert', () => {
    const c = build();
    c.openContact({ contact_id: 'c-1' } as never);
    expect(router.navigate).toHaveBeenCalledWith(['/contacts', 'c-1']);
    router.navigate.mockClear();
    c.openContact({} as never);
    expect(router.navigate).not.toHaveBeenCalled();
  });

  describe('breakdown', () => {
    it('opens and closes a row without navigating', () => {
      const { c, entry } = loaded();
      expect((c as any).isExpanded(entry)).toBe(false);
      const event = click();
      c.toggleExpanded(entry, event);
      expect(event.stopPropagation).toHaveBeenCalled();
      expect((c as any).isExpanded(entry)).toBe(true);
      c.toggleExpanded(entry, click());
      expect((c as any).isExpanded(entry)).toBe(false);
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('keeps rows independent', () => {
      billingService.getStatements.mockReturnValue(of([
        statement(), statement({ contact_id: 'c-2', contact_name: 'Sam Roe' }),
      ]));
      const { c } = loaded();
      const [a, b] = (c as any).dataSource.data as BillingEntry[];
      c.toggleExpanded(a, click());
      expect((c as any).isExpanded(a)).toBe(true);
      expect((c as any).isExpanded(b)).toBe(false);
    });

    it('an entry without a contact id never expands', () => {
      const { c } = loaded();
      const event = click();
      c.toggleExpanded({} as BillingEntry, event);
      expect(event.stopPropagation).toHaveBeenCalled();
      expect((c as any).isExpanded({} as BillingEntry)).toBe(false);
    });

    it('collapses every row when the month changes', () => {
      const { c, entry } = loaded();
      c.toggleExpanded(entry, click());
      c.shiftMonth(1);
      expect((c as any).isExpanded((c as any).dataSource.data[0])).toBe(false);
    });

    it('describes lines for the template', () => {
      const c = build();
      const line = statementLine({ from: '2026-07-14', sessions_billed: 3, flags: ['prorated_start'] });
      expect((c as any).linePeriod(line)).toBe('From Jul 14');
      expect((c as any).lineSessions(line)).toBe('3 of 4');
      expect((c as any).lineLabels(line)).toEqual(['Prorated start']);
    });
  });

  const dueOf = (entry: BillingEntry, index = 0): EntryDue => entry.dues![index];

  describe('paid toggle', () => {
    it('persists the full record and updates the row', () => {
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), true);
      const record = billingService.upsertBillingRecord.mock.calls.at(-1)![0];
      expect(record.contact_id).toBe('c-1');
      expect(record.period_start).toBe('2026-07-01');
      expect(record.cycle).toBe(BillingCycle.MONTHLY);
      expect(record.amount).toBe(362);
      expect(record.paid).toBe(true);
      expect(typeof record.paid_date).toBe('string');
      expect('amount_override' in record).toBe(false);
      expect(dueOf(entry).paid).toBe(true);
    });

    it('files a payment note on the family contact when marked paid', () => {
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), true);
      const note = noteService.createNote.mock.calls.at(-1)![0];
      expect(note.message).toBe('Payment received: $362.00 for Jul 1, 2026 (Pat: Succeed)');
      expect(note.recipient_id).toBe('c-1');
      expect(note.recipient).toBe('Casey Lee');
      expect(note.author).toBe('Ann');
      expect(note.author_id).toBe('c-admin');
      expect(note.type).toBe('');
      expect(typeof note.date_time).toBe('string');
    });

    it('omits the package list from the note when there is none', () => {
      const { c, entry } = loaded();
      entry.packages = '';
      c.togglePaid(entry, dueOf(entry), true);
      expect(noteService.createNote.mock.calls.at(-1)![0].message)
        .toBe('Payment received: $362.00 for Jul 1, 2026');
    });

    it('does not file a note when un-marking paid', () => {
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), false);
      expect(noteService.createNote).not.toHaveBeenCalled();
      expect(billingService.upsertBillingRecord).toHaveBeenCalledWith(
        expect.objectContaining({ paid: false, paid_date: undefined }),
      );
    });

    it('a note failure never blocks the paid toggle', () => {
      noteService.createNote.mockReturnValue(throwError(() => new Error('note boom')));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), true);
      expect(dueOf(entry).paid).toBe(true);
    });

    it('carries the loaded override so the full-record upsert never drops it', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({ dues: [statementDue({ override: 150, amount: 150 })] }),
      ]));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), true);
      const saved = billingService.upsertBillingRecord.mock.calls.at(-1)![0] as BillingRecord;
      expect(saved.amount).toBe(150);
      expect(saved.amount_override).toBe(150);
    });

    it('carries a $0 override too', () => {
      billingService.getStatements.mockReturnValue(of([
        semiStatement({ dues: [
          statementDue({ derived: 181, amount: 181 }),
          statementDue({ day: 15, period_start: '2026-07-15', derived: 181, override: 0, amount: 0 }),
        ] }),
      ]));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry, 1), true);
      const saved = billingService.upsertBillingRecord.mock.calls.at(-1)![0] as BillingRecord;
      expect(saved.amount).toBe(0);
      expect(saved.amount_override).toBe(0);
    });

    it('toggles the 15th of a semi-monthly family', () => {
      billingService.getStatements.mockReturnValue(of([semiStatement()]));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry, 1), true);
      expect(billingService.upsertBillingRecord).toHaveBeenCalledWith(
        expect.objectContaining({ period_start: '2026-07-15', cycle: 'semi_monthly', amount: 181, paid: true }),
      );
      expect(dueOf(entry, 1).paid).toBe(true);
      expect(dueOf(entry, 0).paid).toBe(false);
      expect(noteService.createNote.mock.calls.at(-1)![0].message)
        .toBe('Payment received: $181.00 for Jul 15, 2026 (Pat: Succeed)');
    });

    it('toggles the 15th of a monthly family', () => {
      billingService.getStatements.mockReturnValue(of([splitMonthlyStatement()]));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry, 1), true);
      expect(billingService.upsertBillingRecord).toHaveBeenCalledWith(
        expect.objectContaining({ period_start: '2026-07-15', cycle: 'monthly', amount: 343.9, paid: true }),
      );
      expect(dueOf(entry, 1).paid).toBe(true);
    });

    it('toggles a weekly due under its own date', () => {
      billingService.getStatements.mockReturnValue(of([statement({
        cycle: 'weekly',
        dues: [
          statementDue({ day: 3, period_start: '2026-07-03', derived: 83.54, amount: 83.54 }),
          statementDue({ day: 10, period_start: '2026-07-10', derived: 83.54, amount: 83.54 }),
        ],
      })]));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry, 1), true);
      expect(billingService.upsertBillingRecord).toHaveBeenCalledWith(
        expect.objectContaining({ period_start: '2026-07-10', cycle: 'weekly', amount: 83.54, paid: true }),
      );
      expect(noteService.createNote.mock.calls.at(-1)![0].message)
        .toBe('Payment received: $83.54 for Jul 10, 2026 (Pat: Succeed)');
    });

    it('keeps the row state when persisting fails', () => {
      billingService.upsertBillingRecord.mockReturnValue(throwError(() => new Error('x')));
      const { c, entry } = loaded();
      c.togglePaid(entry, dueOf(entry), true);
      expect(dueOf(entry).paid).toBe(false);
      expect(noteService.createNote).not.toHaveBeenCalled();
    });
  });

  describe('a divided bill', () => {
    const divided = (): { c: Billing; entry: BillingEntry; main: EntryPart; other: EntryPart } => {
      billingService.getStatements.mockReturnValue(of([dividedStatement()]));
      const { c, entry } = loaded();
      const [main, other] = dueOf(entry).parts!;
      return { c, entry, main, other };
    };
    const lastRecord = (): BillingRecord => billingService.upsertBillingRecord.mock.calls.at(-1)![0];

    it("an extra parent's box records their own part under their id", () => {
      const { c, entry, main, other } = divided();
      c.togglePaid(entry, dueOf(entry), true, other);
      const record = lastRecord();
      expect(record).toEqual({
        contact_id: 'c-1', payer_id: 'c-2', period_start: '2026-07-01', cycle: BillingCycle.MONTHLY,
        amount: 90.5, paid: true, paid_date: expect.any(String),
      });
      expect(other.paid).toBe(true);
      expect(main.paid).toBe(false);
      expect(dueOf(entry).paid).toBe(false);
    });

    it("the main parent's box is the family's own record", () => {
      const { c, entry, main, other } = divided();
      c.togglePaid(entry, dueOf(entry), true, main);
      const record = lastRecord();
      expect('payer_id' in record).toBe(false);
      expect(record.contact_id).toBe('c-1');
      expect(record.amount).toBe(271.5);
      expect(main.paid).toBe(true);
      expect(dueOf(entry).paid).toBe(true);
      expect(other.paid).toBe(false);
    });

    it("the override stays on the family's record and is never sent with an extra parent's payment", () => {
      billingService.getStatements.mockReturnValue(of([dividedStatement({
        dues: [statementDue({
          override: 300, amount: 300,
          parts: [
            { contact_id: 'c-1', name: 'Casey Lee', primary: true, amount: 225, paid: false },
            { contact_id: 'c-2', name: 'Jordan Reed', primary: false, amount: 75, paid: false },
          ],
        })],
      })]));
      const { c, entry } = loaded();
      const [main, other] = dueOf(entry).parts!;
      c.togglePaid(entry, dueOf(entry), true, main);
      expect(lastRecord().amount_override).toBe(300);
      expect(lastRecord().amount).toBe(225);
      c.togglePaid(entry, dueOf(entry), true, other);
      expect('amount_override' in lastRecord()).toBe(false);
      expect(lastRecord().amount).toBe(75);
    });

    it('the payment note on the family names who paid', () => {
      const { c, entry, main, other } = divided();
      c.togglePaid(entry, dueOf(entry), true, other);
      const note = noteService.createNote.mock.calls.at(-1)![0];
      expect(note.message).toBe('Payment received from Jordan Reed: $90.50 for Jul 1, 2026 (Pat: Succeed)');
      expect(note.recipient_id).toBe('c-1');
      expect(note.recipient).toBe('Casey Lee');
      c.togglePaid(entry, dueOf(entry), true, main);
      expect(noteService.createNote.mock.calls.at(-1)![0].message)
        .toBe('Payment received from Casey Lee: $271.50 for Jul 1, 2026 (Pat: Succeed)');
    });

    it('un-marking a part clears it without a note', () => {
      const { c, entry, other } = divided();
      other.paid = true;
      c.togglePaid(entry, dueOf(entry), false, other);
      expect(lastRecord().paid).toBe(false);
      expect(lastRecord().paid_date).toBeUndefined();
      expect(lastRecord().payer_id).toBe('c-2');
      expect(other.paid).toBe(false);
      expect(noteService.createNote).not.toHaveBeenCalled();
    });

    it('keeps the part as it was when saving fails', () => {
      billingService.upsertBillingRecord.mockReturnValue(throwError(() => new Error('x')));
      const { c, entry, other } = divided();
      c.togglePaid(entry, dueOf(entry), true, other);
      expect(other.paid).toBe(false);
      expect(noteService.createNote).not.toHaveBeenCalled();
    });

    it('re-reads the month after an override, so every part follows the new amount', () => {
      scholarshipService.getScholarshipRecordsByMonth.mockReturnValue(of([{ contact_id: 'c-1', scholarship_state: 'PA' }]));
      const { c, entry } = divided();
      c.toggleExpanded(entry, click());
      billingService.getStatements.mockReturnValue(of([dividedStatement({
        dues: [statementDue({
          override: 300, amount: 300,
          parts: [
            { contact_id: 'c-1', name: 'Casey Lee', primary: true, amount: 225, paid: false },
            { contact_id: 'c-2', name: 'Jordan Reed', primary: false, amount: 75, paid: false },
          ],
        })],
      })]));
      dialogResult = { amount_override: 300 };
      c.openOverrideDialog(entry, dueOf(entry), click());

      expect(billingService.setAmountOverride).toHaveBeenCalledWith(expect.objectContaining({ amount_override: 300 }));
      expect(billingService.getStatements).toHaveBeenCalledTimes(2);
      expect(billingService.getStatements).toHaveBeenLastCalledWith('2026-07');
      const fresh = (c as any).dataSource.data[0] as BillingEntry;
      expect(dueOf(fresh).parts!.map(part => part.amount)).toEqual([225, 75]);
      expect(dueOf(fresh).override).toBe(300);
      expect(fresh.total).toBe(300);
      expect(fresh.scholarship).toEqual({ contact_id: 'c-1', scholarship_state: 'PA' });
      // The admin keeps their place: the open row stays open and no spinner appears.
      expect((c as any).isExpanded(fresh)).toBe(true);
      expect((c as any).loading).toBe(false);
    });

    it('says so loudly when the month cannot be re-read after an override', () => {
      const { c, entry } = divided();
      billingService.getStatements.mockReturnValue(throwError(() => new Error('offline')));
      dialogResult = { amount_override: 300 };
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect((c as any).hasError).toBe(true);
      expect((c as any).dataSource.data).toEqual([]);
    });

    it('an undivided family is still patched in place after an override, without a re-read', () => {
      const { c, entry } = loaded();
      dialogResult = { amount_override: 200 };
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(billingService.getStatements).toHaveBeenCalledTimes(1);
      expect(dueOf(entry).amount).toBe(200);
    });
  });

  describe('amount overrides', () => {
    it('knows which dues are overridden', () => {
      billingService.getStatements.mockReturnValue(of([
        semiStatement({ dues: [
          statementDue({ derived: 181, override: 0, amount: 0 }),
          statementDue({ day: 15, period_start: '2026-07-15', derived: 181, amount: 181 }),
        ] }),
      ]));
      const { c, entry } = loaded();
      expect((c as any).isOverridden(dueOf(entry))).toBe(true);
      expect((c as any).isOverridden(dueOf(entry, 1))).toBe(false);
      expect(c.overrideTooltip(dueOf(entry))).toBe('Overridden — calculated amount $181.00');
    });

    it('opens the dialog with the derived/current amounts and never navigates', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({ dues: [statementDue({ override: 150, amount: 150 })] }),
      ]));
      const { c, entry } = loaded();
      const event = click();
      c.openOverrideDialog(entry, dueOf(entry), event);
      expect(event.stopPropagation).toHaveBeenCalled();
      expect(dialog.open).toHaveBeenCalledWith(expect.anything(), {
        data: { contactName: 'Casey Lee', periodLabel: 'Due 1st — July 2026', derived: 362, current: 150 },
        width: '420px',
      });
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('persists a dialog result and patches the row (custom amount, then clear)', () => {
      const { c, entry } = loaded();
      const rows = (c as any).dataSource.data;
      dialogResult = { amount_override: 200 };
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(billingService.setAmountOverride).toHaveBeenCalledWith({
        contact_id: 'c-1', period_start: '2026-07-01', cycle: BillingCycle.MONTHLY, amount_override: 200,
      });
      expect(dueOf(entry).amount).toBe(200);
      expect(dueOf(entry).override).toBe(200);
      expect(entry.total).toBe(200);
      expect((c as any).grandTotal).toBe(200);
      // A fresh array so the OnPush table re-renders its footer.
      expect((c as any).dataSource.data).not.toBe(rows);
      expect((c as any).dataSource.data).toEqual(rows);

      dialogResult = { amount_override: null };
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(billingService.setAmountOverride).toHaveBeenLastCalledWith(expect.objectContaining({ amount_override: null }));
      expect(dueOf(entry).amount).toBe(362);
      expect(dueOf(entry).override).toBeNull();
      expect(entry.total).toBe(362);
    });

    it('a cancelled dialog or a failed save changes nothing', () => {
      const { c, entry } = loaded();
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(billingService.setAmountOverride).not.toHaveBeenCalled();
      dialogResult = { amount_override: 0 };
      billingService.setAmountOverride.mockReturnValue(throwError(() => new Error('x')));
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(dueOf(entry).amount).toBe(362);
      expect(dueOf(entry).override).toBeNull();
    });

    it('handles the 15th half and clearing back to a blank derived half', () => {
      billingService.getStatements.mockReturnValue(of([semiStatement()]));
      const { c, entry } = loaded();
      dialogResult = { amount_override: 0 };
      c.openOverrideDialog(entry, dueOf(entry, 1), click());
      expect(dialog.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        data: { contactName: 'Casey Lee', periodLabel: 'Due 15th — July 2026', derived: 181, current: null },
      }));
      expect(billingService.setAmountOverride).toHaveBeenCalledWith({
        contact_id: 'c-1', period_start: '2026-07-15', cycle: BillingCycle.SEMI_MONTHLY, amount_override: 0,
      });
      expect(dueOf(entry, 1).amount).toBe(0);
      expect(dueOf(entry, 1).override).toBe(0);
      expect(dueOf(entry).amount).toBe(181);
      expect(entry.total).toBe(181);

      dueOf(entry, 1).derived = null;
      dialogResult = { amount_override: null };
      c.openOverrideDialog(entry, dueOf(entry, 1), click());
      expect(dueOf(entry, 1).amount).toBeNull();
      expect(entry.total).toBe(181);
    });

    it('overrides the 15th of a monthly family without touching the 1st', () => {
      billingService.getStatements.mockReturnValue(of([splitMonthlyStatement()]));
      const { c, entry } = loaded();
      dialogResult = { amount_override: 0 };
      c.openOverrideDialog(entry, dueOf(entry, 1), click());
      expect(billingService.setAmountOverride).toHaveBeenCalledWith({
        contact_id: 'c-1', period_start: '2026-07-15', cycle: BillingCycle.MONTHLY, amount_override: 0,
      });
      expect(dueOf(entry).amount).toBe(259.35);
      expect(entry.total).toBe(259.35);
    });

    it('labels a weekly due by its date and keys the override on it', () => {
      billingService.getStatements.mockReturnValue(of([statement({
        cycle: 'weekly',
        dues: [statementDue({ day: 10, period_start: '2026-07-10', derived: 83.54, amount: 83.54 })],
      })]));
      const { c, entry } = loaded();
      dialogResult = { amount_override: 50 };
      c.openOverrideDialog(entry, dueOf(entry), click());
      expect(dialog.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        data: { contactName: 'Casey Lee', periodLabel: 'Due Jul 10, 2026', derived: 83.54, current: null },
      }));
      expect(billingService.setAmountOverride).toHaveBeenCalledWith({
        contact_id: 'c-1', period_start: '2026-07-10', cycle: 'weekly', amount_override: 50,
      });
      expect(entry.total).toBe(50);
    });

    it('tolerates sparse entries', () => {
      const { c } = loaded();
      const blank: EntryDue = { period_start: '2026-07-01', label: '1st', derived: null, override: null, amount: null, paid: false };
      c.openOverrideDialog({ name: 'X' } as BillingEntry, blank, click());
      expect(dialog.open).not.toHaveBeenCalled();

      const sparse = { contact_id: 'c-9' } as BillingEntry;
      expect(c.overrideTooltip(blank)).toBe('Overridden — calculated amount —');
      dialogResult = { amount_override: 25 };
      c.openOverrideDialog(sparse, blank, click());
      expect(dialog.open).toHaveBeenCalledWith(expect.anything(), expect.objectContaining({
        data: expect.objectContaining({ contactName: '', derived: null, current: null }),
      }));
      expect(billingService.setAmountOverride).toHaveBeenCalledWith(expect.objectContaining({
        contact_id: 'c-9', cycle: BillingCycle.MONTHLY, amount_override: 25,
      }));
      expect(blank.amount).toBe(25);
      expect(sparse.total).toBe(25);
      dialogResult = { amount_override: null };
      c.openOverrideDialog(sparse, blank, click());
      expect(blank.amount).toBeNull();
      expect(sparse.total).toBe(0);
    });
  });

  it('cycleLabel reads the entry cycle and the weekday of a weekly family', () => {
    const c = build();
    expect((c as any).cycleLabel({ cycle: BillingCycle.SEMI_MONTHLY })).toBe('Semi-monthly');
    expect((c as any).cycleLabel({ cycle: BillingCycle.MONTHLY })).toBe('Monthly');
    expect((c as any).cycleLabel({ cycle: 'weekly', dues: [{ period_start: '2026-10-09' }] })).toBe('Weekly (Fri)');
  });

  it('wires the sort and paginator setters and ignores falsy values', () => {
    const c = build();
    const sort = {} as any;
    const paginator = {} as any;
    (c as any).matSort = sort;
    (c as any).matPaginator = paginator;
    expect((c as any).dataSource.sort).toBe(sort);
    expect((c as any).dataSource.paginator).toBe(paginator);
    (c as any).matSort = undefined;
    (c as any).matPaginator = undefined;
    expect((c as any).dataSource.sort).toBe(sort);
    expect((c as any).dataSource.paginator).toBe(paginator);
  });

  describe('PDF export', () => {
    const lastTable = () => (autoTable as unknown as jest.Mock).mock.calls.at(-1)![1];
    const lastDoc = () => (jsPDF as unknown as jest.Mock).mock.results.at(-1)!.value;

    it('adds one muted line under a family with a scholarship record', () => {
      const { c } = loaded();
      (c as any).dataSource.data = [
        {
          name: 'Casey Lee', total: 362,
          scholarship: { scholarship_state: 'PA', invoice_number: 'INV-7' },
        } as BillingEntry,
        { name: 'Sam Roe', total: 10 } as BillingEntry,
      ];
      c.exportPDF();
      const body = lastTable().body as unknown[][];
      expect(body).toHaveLength(3);
      expect(body[1]).toEqual([{
        content: '    Scholarship: PA · Invoice INV-7',
        colSpan: 6,
        styles: { fontSize: 8, textColor: 90, fontStyle: 'italic' },
      }]);
      expect((body[2] as string[])[0]).toBe('Sam Roe');
    });

    it('covers monthly and semi-monthly rows', () => {
      const { c } = loaded();
      (c as any).dataSource.data = [
        {
          name: 'Casey Lee', packages: 'Pat: Succeed', cycle: BillingCycle.MONTHLY,
          dues: [due({ amount: 362 })], total: 362,
        } as BillingEntry,
        {
          name: 'Sam Roe', packages: 'Kai: Thrive; Rio: Thrive', cycle: BillingCycle.SEMI_MONTHLY,
          dues: [due({ amount: 163 }), due({ period_start: '2026-07-15', label: '15th', amount: 163 })],
          total: 326, discount: 36, discount_percent: 10,
        } as BillingEntry,
        {
          name: 'Wen Kly', packages: 'Fri: Start', cycle: 'weekly',
          dues: [due({ period_start: '2026-07-03', label: 'Jul 3', amount: 63 }), due({ period_start: '2026-07-10', label: 'Jul 10', amount: 63 })],
          total: 126,
        } as BillingEntry,
        { name: 'Both', total: 10, discount: 5, discount_percent: 0 } as BillingEntry,
        {} as BillingEntry,
      ];
      c.exportPDF();

      const doc = lastDoc();
      expect(doc.setFontSize).toHaveBeenNthCalledWith(1, 16);
      expect(doc.setFontSize).toHaveBeenNthCalledWith(2, 10);
      expect(doc.setFont).toHaveBeenNthCalledWith(1, 'helvetica', 'bold');
      expect(doc.setFont).toHaveBeenNthCalledWith(2, 'helvetica', 'normal');
      expect(doc.setTextColor).toHaveBeenNthCalledWith(1, 100);
      expect(doc.setTextColor).toHaveBeenNthCalledWith(2, 0);
      expect(doc.text).toHaveBeenCalledWith('Beyond the Chalkboard Tutoring', 14, 16);
      expect(doc.text).toHaveBeenCalledWith('Billing: July 2026', 14, 23);
      expect(doc.save).toHaveBeenCalledWith('billing-July-2026.pdf');

      const config = lastTable();
      expect(config.startY).toBe(28);
      expect(config.styles).toEqual({ fontSize: 9 });
      expect(config.headStyles).toEqual({ fillColor: [17, 138, 178] });
      expect(config.head).toEqual([['Contact', 'Students', 'Cycle', 'Due', 'Discount', 'Total']]);
      expect(config.body).toEqual([
        ['Casey Lee', 'Pat: Succeed', 'Monthly', 'Jul 1 $362.00', '—', '$362.00'],
        ['Sam Roe', 'Kai: Thrive; Rio: Thrive', 'Semi-monthly', 'Jul 1 $163.00\nJul 15 $163.00', '-$36.00 (10%)', '$326.00'],
        ['Wen Kly', 'Fri: Start', 'Weekly (Fri)', 'Jul 3 $63.00\nJul 10 $63.00', '—', '$126.00'],
        ['Both', '', 'Monthly', '—', '-$5.00', '$10.00'],
        ['', '', 'Monthly', '—', '—', '$0.00'],
      ]);
      expect(config.foot).toEqual([
        ['Grand Total', '', '', '1st $525.00 · 15th $163.00 · weekly $126.00', '', '$824.00'],
      ]);
      expect(config.showFoot).toBe('lastPage');
      expect(config.footStyles).toEqual({ fillColor: [17, 138, 178] });
    });

    it('lists both dues of a monthly family and counts them in the footer', () => {
      billingService.getStatements.mockReturnValue(of([splitMonthlyStatement()]));
      const { c } = loaded();
      c.exportPDF();
      expect(lastTable().body).toEqual([
        ['Casey Lee', 'Pat: Succeed; Kai: Succeed', 'Monthly', 'Jul 1 $259.35\nJul 15 $343.90', '—', '$603.25'],
      ]);
      expect(lastTable().foot).toEqual([
        ['Grand Total', '', '', '1st $259.35 · 15th $343.90', '', '$603.25'],
      ]);
    });

    it("lists each parent's part under a divided due, and who pays what", () => {
      billingService.getStatements.mockReturnValue(of([dividedStatement()]));
      const { c } = loaded();
      c.exportPDF();
      expect(lastTable().body).toEqual([
        ['Casey Lee', 'Pat: Succeed', 'Monthly',
          'Jul 1 $362.00\n   Casey Lee $271.50\n   Jordan Reed $90.50', '—', '$362.00'],
        [{
          content: '    Bill divided: Jordan Reed pays 25% of the bill; Casey Lee pays the rest',
          colSpan: 6,
          styles: { fontSize: 8, textColor: 90, fontStyle: 'italic' },
        }],
      ]);
      expect(lastTable().foot).toEqual([['Grand Total', '', '', '1st $362.00', '', '$362.00']]);
    });

    it('an ordinary full month has no breakdown rows', () => {
      const { c } = loaded();
      c.exportPDF();
      expect(lastTable().body).toEqual([
        ['Casey Lee', 'Pat: Succeed', 'Monthly', 'Jul 1 $362.00', '—', '$362.00'],
      ]);
      expect(lastDoc().text).not.toHaveBeenCalledWith('* manually overridden amount', 120, 23);
    });

    it('an unusual month lists its lines, discount and group fee', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({
          lines: [
            statementLine({
              from: '2026-07-14', sessions_billed: 3, amount: 250.62, net: 225.56,
              discount_percent: 10, discount_amount: 25.06, flags: ['prorated_start', 'discount'],
            }),
            statementLine({ student_name: 'Sam', package: 'Start' }),
          ],
          flags: ['prorated_start', 'discount'],
          sibling_discount_percent: 5,
          sibling_discount_amount: 29.38,
          group_fee: 75,
          group_students: ['Sam'],
          dues: [statementDue({ derived: 633.18, amount: 633.18 })],
        }),
      ]));
      const { c } = loaded();
      c.exportPDF();
      const styles = { fontSize: 8, textColor: 90, fontStyle: 'italic' };
      expect(lastTable().body).toEqual([
        ['Casey Lee', 'Pat: Succeed; Sam: Start; Sam: BTC & Me', 'Monthly', 'Jul 1 $633.18', '-$54.44', '$633.18'],
        [
          { content: '    Pat: Succeed, from Jul 14, 3 of 4 sessions at $83.54, less 10% ($25.06) [Prorated start, Discount]', colSpan: 5, styles },
          { content: '$225.56', styles },
        ],
        [
          { content: '    Sam: Start, full month', colSpan: 5, styles },
          { content: '$362.00', styles },
        ],
        [
          { content: '    Sibling discount 5%', colSpan: 5, styles },
          { content: '-$29.38', styles },
        ],
        [
          { content: '    BTC & Me fee (Sam)', colSpan: 5, styles },
          { content: '$75.00', styles },
        ],
      ]);
    });

    it('a flagged month without extras lists only its lines', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({
          lines: [statementLine({ to: '2026-07-18', sessions_billed: 2, amount: 167.08, net: 167.08, flags: ['prorated_end'] })],
          flags: ['prorated_end'],
        }),
      ]));
      const { c } = loaded();
      c.exportPDF();
      expect(lastTable().body).toHaveLength(2);
      expect(lastTable().body[1][0].content)
        .toBe('    Pat: Succeed, through Jul 18, 2 of 4 sessions at $83.54 [Prorated end]');
    });

    it('a labelled row without a statement has no breakdown rows', () => {
      const { c } = loaded();
      (c as any).dataSource.data = [{ name: 'X', labels: ['Discount'], total: 1 } as BillingEntry];
      c.exportPDF();
      expect(lastTable().body).toHaveLength(1);
    });

    it('marks overridden dues, "No charge" for zero, and adds a footnote', () => {
      billingService.getStatements.mockReturnValue(of([
        semiStatement({ dues: [
          statementDue({ derived: 181, override: 150, amount: 150 }),
          statementDue({ day: 15, period_start: '2026-07-15', derived: 181, override: 0, amount: 0 }),
        ] }),
      ]));
      const { c } = loaded();
      c.exportPDF();
      expect(lastTable().body[0][3]).toBe('Jul 1 $150.00*\nJul 15 No charge');
      expect(lastDoc().text).toHaveBeenCalledWith('* manually overridden amount', 120, 23);
    });

    it('adds the footnote when only the 15th is overridden', () => {
      billingService.getStatements.mockReturnValue(of([
        semiStatement({ dues: [
          statementDue({ derived: 181, amount: 181 }),
          statementDue({ day: 15, period_start: '2026-07-15', derived: 181, override: 5, amount: 5 }),
        ] }),
      ]));
      const { c } = loaded();
      c.exportPDF();
      expect(lastTable().body[0][3]).toBe('Jul 1 $181.00\nJul 15 $5.00*');
      expect(lastDoc().text).toHaveBeenCalledWith('* manually overridden amount', 120, 23);
    });
  });

  describe('grand total', () => {
    it('sums the Total column across all rows, re-rounded', () => {
      const c = build();
      (c as any).dataSource.data = [
        { total: 0.1 } as BillingEntry,
        { total: 0.2 } as BillingEntry,
        {} as BillingEntry,
      ];
      expect((c as any).grandTotal).toBe(0.3);
    });

    it('is zero with no rows', () => {
      const c = build();
      expect((c as any).grandTotal).toBe(0);
      expect((c as any).grandDues).toEqual({ first: 0, fifteenth: 0, weekly: 0 });
      expect((c as any).grandDuesText).toBe('');
    });

    it('sums the dues by date kind null-safely, re-rounded, and words them', () => {
      const c = build();
      (c as any).dataSource.data = [
        { dues: [due({ amount: 0.1 }), due({ label: '15th', amount: 0.2 })] } as BillingEntry,
        { dues: [due({ amount: 0.2 }), due({ label: '15th', amount: null })] } as BillingEntry,
        { dues: [due({ label: 'Oct 9', amount: 1.5 }), due({ label: 'Oct 16', amount: 1.5 })] } as BillingEntry,
        {} as BillingEntry,
      ];
      expect((c as any).grandDues).toEqual({ first: 0.3, fifteenth: 0.2, weekly: 3 });
      expect((c as any).grandDuesText).toBe('1st $0.30 · 15th $0.20 · weekly $3.00');
      (c as any).dataSource.data = [{ dues: [due({ amount: 5 })] } as BillingEntry];
      expect((c as any).grandDuesText).toBe('1st $5.00');
    });
  });

  // Rendered against the template so a template error (a missing cell def, a
  // bad binding in the breakdown row) cannot slip through.
  describe('template', () => {
    const render = () => {
      TestBed.resetTestingModule();
      TestBed.configureTestingModule({
        imports: [Billing],
        providers: [provideNoopAnimations(), ...providers],
      });
      const fixture = TestBed.createComponent(Billing);
      fixture.componentInstance.selectedDate = new Date(2026, 6, 10);
      fixture.detectChanges();
      return fixture;
    };
    const text = (fixture: ReturnType<typeof render>): string =>
      (fixture.nativeElement as HTMLElement).textContent ?? '';

    it('renders the month, the rows and the footer', () => {
      const fixture = render();
      expect(text(fixture)).toContain('July 2026');
      expect(text(fixture)).toContain('Casey Lee');
      expect(text(fixture)).toContain('Grand Total');
      expect(text(fixture)).toContain('$362.00');
      expect(text(fixture)).not.toContain('Calculated total');
    });

    it('renders the 15th of a monthly family with its own amount and paid box', () => {
      billingService.getStatements.mockReturnValue(of([splitMonthlyStatement()]));
      const fixture = render();
      const lines = [...fixture.nativeElement.querySelectorAll('.due-line')] as HTMLElement[];
      expect(lines).toHaveLength(2);
      expect(lines[1].textContent).toContain('15th');
      expect(lines[1].textContent).toContain('$343.90');
      const boxes = [...fixture.nativeElement.querySelectorAll('td.paid-cell mat-checkbox')] as HTMLElement[];
      expect(boxes.map(box => box.textContent?.trim())).toEqual(['1st', '15th']);
    });

    describe('a divided bill', () => {
      const boxes = (fixture: ReturnType<typeof render>): HTMLElement[] =>
        [...fixture.nativeElement.querySelectorAll('td.paid-cell mat-checkbox')] as HTMLElement[];

      it("lists each parent's part under the due, with a paid box each", () => {
        billingService.getStatements.mockReturnValue(of([dividedStatement()]));
        const fixture = render();
        const parts = [...fixture.nativeElement.querySelectorAll('.due-part')] as HTMLElement[];
        expect(parts.map(part => [...part.querySelectorAll('span')].map(span => span.textContent!.trim())))
          .toEqual([['Casey Lee', '$271.50'], ['Jordan Reed', '$90.50']]);
        expect(fixture.nativeElement.querySelectorAll('.due-line')).toHaveLength(1);
        expect(boxes(fixture).map(box => box.textContent?.trim())).toEqual(['Casey Lee', 'Jordan Reed']);
        // The family row and the totals stay one family's.
        expect(fixture.nativeElement.querySelectorAll('tr.billing-row-link')).toHaveLength(1);
        expect(text(fixture)).toContain('$362.00');
      });

      it("ticking a parent's box records that parent's payment", () => {
        billingService.getStatements.mockReturnValue(of([dividedStatement()]));
        const fixture = render();
        (boxes(fixture)[1].querySelector('input') as HTMLInputElement).click();
        fixture.detectChanges();
        expect(billingService.upsertBillingRecord).toHaveBeenCalledWith(
          expect.objectContaining({ contact_id: 'c-1', payer_id: 'c-2', amount: 90.5, paid: true }));
        expect(router.navigate).not.toHaveBeenCalled();
      });

      it('names the due as well when the month has more than one, and shows who has paid', () => {
        const part = (id: string, name: string, primary: boolean, amount: number, paid = false) =>
          ({ contact_id: id, name, primary, amount, paid });
        billingService.getStatements.mockReturnValue(of([dividedStatement({
          cycle: 'semi_monthly',
          dues: [
            statementDue({ derived: 181, amount: 181, parts: [part('c-1', 'Casey Lee', true, 135.75, true), part('c-2', 'Jordan Reed', false, 45.25)] }),
            statementDue({ day: 15, period_start: '2026-07-15', derived: 181, amount: 181,
              parts: [part('c-1', 'Casey Lee', true, 135.75), part('c-2', 'Jordan Reed', false, 45.25)] }),
          ],
        })]));
        const fixture = render();
        expect(boxes(fixture).map(box => box.textContent?.trim()))
          .toEqual(['1st: Casey Lee', '1st: Jordan Reed', '15th: Casey Lee', '15th: Jordan Reed']);
        expect(boxes(fixture).map(box => (box.querySelector('input') as HTMLInputElement).checked))
          .toEqual([true, false, false, false]);
      });

      it('gives no box to a parent who owes nothing of a due', () => {
        billingService.getStatements.mockReturnValue(of([dividedStatement({
          payers: [{ contact_id: 'c-2', name: 'Jordan Reed', kind: 'fixed', value: 500 }],
          dues: [statementDue({
            parts: [
              { contact_id: 'c-1', name: 'Casey Lee', primary: true, amount: 0, paid: false },
              { contact_id: 'c-2', name: 'Jordan Reed', primary: false, amount: 362, paid: false },
            ],
          })],
        })]));
        const fixture = render();
        expect(boxes(fixture).map(box => box.textContent?.trim())).toEqual(['Jordan Reed']);
        expect(fixture.nativeElement.querySelectorAll('.due-part')).toHaveLength(2);
      });

      it('says who pays what in the opened row, and nothing of the kind for an undivided family', () => {
        billingService.getStatements.mockReturnValue(of([dividedStatement(), statement({ contact_id: 'c-5', contact_name: 'Sam Roe' })]));
        const fixture = render();
        const buttons = [...fixture.nativeElement.querySelectorAll('.expand-button')] as HTMLButtonElement[];
        buttons.forEach(button => button.click());
        fixture.detectChanges();
        const details = [...fixture.nativeElement.querySelectorAll('.billing-detail')] as HTMLElement[];
        expect(details[0].textContent).toContain('Bill divided');
        expect(details[0].textContent).toContain('Jordan Reed pays 25% of the bill; Casey Lee pays the rest');
        expect(details[1].textContent).not.toContain('Bill divided');
        expect(fixture.nativeElement.querySelectorAll('.due-part')).toHaveLength(2);
      });
    });

    it('renders labels and the breakdown once a row is opened', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({
          lines: [
            statementLine({
              from: '2026-07-14', sessions_billed: 3, amount: 250.62, net: 225.56,
              discount_percent: 10, discount_amount: 25.06, flags: ['prorated_start', 'discount'],
            }),
            statementLine({ kind: 'prior_package', package: 'Previous package', to: '2026-07-13', rate: 0, amount: 63, net: 63 }),
          ],
          flags: ['prorated_start', 'discount'],
          package_subtotal: 288.56,
          sibling_discount_percent: 5,
          sibling_discount_amount: 14.43,
          group_fee: 75,
          group_students: ['Pat'],
          total: 349.13,
          needs_attention: true,
          dues: [statementDue({ derived: 349.13, amount: 349.13 })],
        }),
      ]));
      const fixture = render();
      expect(text(fixture)).toContain('Prorated start');
      expect(fixture.nativeElement.querySelector('.attention-icon')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.billing-detail')).toBeNull();

      (fixture.nativeElement.querySelector('.expand-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      const detail = fixture.nativeElement.querySelector('.billing-detail') as HTMLElement;
      expect(detail).not.toBeNull();
      expect(detail.textContent).toContain('From Jul 14');
      expect(detail.textContent).toContain('3 of 4');
      expect(detail.textContent).toContain('-$25.06');
      expect(detail.textContent).toContain('Previous package');
      expect(detail.textContent).toContain('Sibling discount (5%)');
      expect(detail.textContent).toContain('BTC & Me (Pat)');
      expect(detail.textContent).toContain('$349.13');
      expect(fixture.nativeElement.querySelector('.billing-detail-open')).not.toBeNull();
      expect(router.navigate).not.toHaveBeenCalled();
    });

    it('shows the Scholarship chip and the record in the opened row', () => {
      scholarshipService.getScholarshipRecordsByMonth.mockReturnValue(of([{
        contact_id: 'c-1',
        month: '2026-07',
        scholarship_state: 'PA',
        invoice_number: 'INV-7',
        date_funds_requested_by_btc: new Date(2026, 6, 2),
        invoice_paid_date: new Date(2026, 6, 20),
      }]));
      const fixture = render();
      const chip = fixture.nativeElement.querySelector('.scholarship-chip') as HTMLElement;
      expect(chip.textContent?.trim()).toBe('Scholarship');
      expect(fixture.nativeElement.querySelector('.detail-scholarship')).toBeNull();

      (fixture.nativeElement.querySelector('.expand-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      const detail = fixture.nativeElement.querySelector('.detail-scholarship') as HTMLElement;
      const rows = Array.from(detail.querySelectorAll('div')).map(div =>
        [div.querySelector('dt')?.textContent?.trim(), div.querySelector('dd')?.textContent?.trim()]);
      expect(rows).toEqual([
        ['Scholarship', 'PA'],
        ['Funds requested by BTC', '7/2/2026'],
        ['Funds requested by family', '—'],
        ['Invoice number', 'INV-7'],
        ['Invoice paid', '7/20/2026'],
      ]);
    });

    it('shows no chip and no scholarship block for a family without a record', () => {
      const fixture = render();
      expect(fixture.nativeElement.querySelector('.scholarship-chip')).toBeNull();
      (fixture.nativeElement.querySelector('.expand-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.billing-detail')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.detail-scholarship')).toBeNull();
    });

    it('renders a group-only family without a line table', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({
          lines: [], package_subtotal: 0, group_fee: 75, group_students: ['Pat'], total: 75,
          dues: [statementDue({ derived: 75, amount: 75 })],
        }),
      ]));
      const fixture = render();
      (fixture.nativeElement.querySelector('.expand-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.detail-table')).toBeNull();
      expect(fixture.nativeElement.querySelector('.detail-summary')).not.toBeNull();
    });

    it('renders the closed label and the legacy note', () => {
      billingService.getStatements.mockReturnValue(of([
        statement({ lines: [], legacy: true, frozen_at: '2026-08-01T10:00:00.000Z' }),
      ]));
      const fixture = render();
      expect(text(fixture)).toContain('Closed Aug 1, 2026');
      expect(fixture.nativeElement.querySelector('.legacy-note')).toBeNull();
      (fixture.nativeElement.querySelector('.expand-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.legacy-note')).not.toBeNull();
      expect(fixture.nativeElement.querySelector('.detail-table')).toBeNull();
    });

    it('an open month shows neither', () => {
      const fixture = render();
      expect(text(fixture)).not.toContain('Closed');
      (fixture.nativeElement.querySelector('.expand-button') as HTMLButtonElement).click();
      fixture.detectChanges();
      expect(fixture.nativeElement.querySelector('.legacy-note')).toBeNull();
    });

    it('renders the error, empty and non-admin states', () => {
      billingService.getStatements.mockReturnValue(throwError(() => new Error('boom')));
      expect(text(render())).toContain("Billing couldn't be calculated for this month.");
      billingService.getStatements.mockReturnValue(of([]));
      expect(text(render())).toContain('No billable contacts for this month.');
      isAdmin = false;
      expect(text(render())).toContain('Billing is available to administrators only.');
    });
  });
});
