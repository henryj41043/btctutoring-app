import {Statement, StatementDue, StatementLine} from '../app/models/statement.model';

export const statementLine = (over: Partial<StatementLine> = {}): StatementLine => ({
  student_id: 's-1',
  student_name: 'Pat',
  kind: 'package',
  package: 'Succeed',
  from: '2026-07-01',
  to: '2026-07-31',
  sessions_billed: 4,
  sessions_in_month: 4,
  rate: 83.54,
  monthly_price: 362,
  amount: 362,
  discount_percent: 0,
  discount_amount: 0,
  net: 362,
  flags: [],
  ...over,
});

export const statementDue = (over: Partial<StatementDue> = {}): StatementDue => ({
  day: 1,
  period_start: '2026-07-01',
  derived: 362,
  override: null,
  amount: 362,
  paid: false,
  ...over,
});

/** A monthly family billed one full $362 month (July 2026). */
export const statement = (over: Partial<Statement> = {}): Statement => ({
  contact_id: 'c-1',
  contact_name: 'Casey Lee',
  month: '2026-07',
  cycle: 'monthly',
  lines: [statementLine()],
  package_gross: 362,
  package_subtotal: 362,
  sibling_discount_percent: 0,
  sibling_discount_amount: 0,
  group_fee: 0,
  group_students: [],
  total: 362,
  dues: [statementDue()],
  total_due: 362,
  flags: [],
  needs_attention: false,
  ...over,
});

/** The same family on the semi-monthly cycle: $181 on the 1st and the 15th. */
export const semiStatement = (over: Partial<Statement> = {}): Statement => statement({
  cycle: 'semi_monthly',
  dues: [
    statementDue({derived: 181, amount: 181}),
    statementDue({day: 15, period_start: '2026-07-15', derived: 181, amount: 181}),
  ],
  ...over,
});

/** A monthly family with one child due on the 1st and one on the 15th. */
export const splitMonthlyStatement = (over: Partial<Statement> = {}): Statement => statement({
  lines: [
    statementLine({amount: 259.35, net: 259.35}),
    statementLine({student_id: 's-2', student_name: 'Kai', amount: 343.9, net: 343.9, due_day: 15}),
  ],
  total: 603.25,
  total_due: 603.25,
  dues: [
    statementDue({derived: 259.35, amount: 259.35, paid: true}),
    statementDue({day: 15, period_start: '2026-07-15', derived: 343.9, amount: 343.9}),
  ],
  ...over,
});

/** The $362 family with a second parent who pays a quarter of the bill. */
export const dividedStatement = (over: Partial<Statement> = {}): Statement => statement({
  payers: [{contact_id: 'c-2', name: 'Jordan Reed', kind: 'percent', value: 25}],
  dues: [statementDue({
    parts: [
      {contact_id: 'c-1', name: 'Casey Lee', primary: true, amount: 271.5, paid: false},
      {contact_id: 'c-2', name: 'Jordan Reed', primary: false, amount: 90.5, paid: false},
    ],
  })],
  ...over,
});
