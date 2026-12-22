import {BillingShare} from '../models/guardian.model';
import {Statement} from '../models/statement.model';
import {formatMoney} from './statement-view';

/** 'YYYY-MM' as e.g. 'February 2027'. */
export function monthName(month: string): string {
  const [y, m] = month.split('-').map(Number);
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', {month: 'long', year: 'numeric'});
}

/** The share in force in a month ('YYYY-MM'); null when they pay nothing. */
export function shareInForce(shares: BillingShare[] | undefined, month: string): BillingShare | null {
  let latest: BillingShare | null = null;
  for (const share of shares ?? []) {
    if (share.from_month <= month && (!latest || share.from_month > latest.from_month)) {
      latest = share;
    }
  }
  return latest && latest.value > 0 ? latest : null;
}

/** True when someone pays a share in the month, or will in a later one. */
export function hasShareFrom(shares: BillingShare[] | undefined, month: string): boolean {
  return shareInForce(shares, month) !== null
    || (shares ?? []).some(share => share.from_month > month && share.value > 0);
}

/** '50% of the bill', '$200.00 a month' or 'no part of the bill'. */
export function shareText(share: Pick<BillingShare, 'kind' | 'value'> | null): string {
  if (!share || !(share.value > 0)) return 'no part of the bill';
  return share.kind === 'fixed' ? `${formatMoney(share.value)} a month` : `${share.value}% of the bill`;
}

/** What someone pays now, then every change planned after it, soonest first. */
export function shareLines(shares: BillingShare[] | undefined, month: string): string[] {
  const planned = (shares ?? [])
    .filter(share => share.from_month > month)
    .sort((a, b) => a.from_month.localeCompare(b.from_month));
  return [
    `Pays ${shareText(shareInForce(shares, month))}`,
    ...planned.map(share => `From ${monthName(share.from_month)}: ${shareText(share)}`),
  ];
}

/** 'Jordan Reed pays 50% of the bill; Casey Lee pays the rest' ('' when the bill is not divided). */
export function splitSummary(statement: Pick<Statement, 'payers' | 'contact_name'> | undefined): string {
  const payers = statement?.payers ?? [];
  if (payers.length === 0) return '';
  return [...payers.map(payer => `${payer.name} pays ${shareText(payer)}`), `${statement!.contact_name} pays the rest`]
    .join('; ');
}
