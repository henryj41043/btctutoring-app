/**
 * Billing v2 statement: what one family owes in a month, calculated by the
 * service (GET /billing/statements). The app only displays it.
 */
export type LineFlag =
  | 'prorated_start'
  | 'prorated_end'
  | 'package_change'
  | 'price_override'
  | 'discount'
  | 'unpriced'
  /** Statement-level: every line is $0 (a ghost package), nothing is owed. */
  | 'no_charge';

export interface StatementLine {
  student_id?: string;
  student_name: string;
  /** 'package' = a service segment; 'prior_package' = a legacy mid-month change portion. */
  kind: 'package' | 'prior_package';
  package: string;
  /** 'YYYY-MM-DD' first and last billed day inside the month. */
  from: string;
  to: string;
  sessions_billed: number;
  sessions_in_month: number;
  rate: number;
  monthly_price: number;
  /** The charge before the student discount. */
  amount: number;
  discount_percent: number;
  discount_amount: number;
  /** The charge after the student discount. */
  net: number;
  flags: LineFlag[];
  /** Weekly families: the line's charge per Sunday–Saturday week. */
  weeks?: {week_start: string; sessions: number; amount: number}[];
  /** Monthly families: 15 when this student's month is due on the 15th. */
  due_day?: 15;
}

/** One parent's part of a due, when the family's bill is divided. */
export interface DuePart {
  contact_id: string;
  name: string;
  /** The main parent: they pay what the others do not. */
  primary: boolean;
  amount: number;
  paid: boolean;
  paid_date?: string;
}

/** An extra parent who pays part of a month's bill. */
export interface BillPayer {
  contact_id: string;
  name: string;
  kind: 'percent' | 'fixed';
  value: number;
}

export interface StatementDue {
  day: number;
  period_start: string;
  derived: number;
  override: number | null;
  amount: number;
  /** A divided due is paid once everyone who owes a part has paid it. */
  paid: boolean;
  paid_date?: string;
  invoice_number?: string;
  /** Who pays what, main parent first; absent when the bill is not divided. */
  parts?: DuePart[];
}

export interface Statement {
  contact_id: string;
  contact_name: string;
  /** 'YYYY-MM' */
  month: string;
  cycle: 'monthly' | 'semi_monthly' | 'weekly';
  lines: StatementLine[];
  package_gross: number;
  package_subtotal: number;
  sibling_discount_percent: number;
  sibling_discount_amount: number;
  group_fee: number;
  group_students: string[];
  total: number;
  dues: StatementDue[];
  total_due: number;
  flags: LineFlag[];
  needs_attention: boolean;
  /** Set once the month has closed: the statement no longer recalculates. */
  frozen_at?: string;
  /** The extra parents who pay part of this month; absent when the bill is not divided. */
  payers?: BillPayer[];
  /** A month from before Billing v2: totals from the billing records, no line detail. */
  legacy?: boolean;
}
