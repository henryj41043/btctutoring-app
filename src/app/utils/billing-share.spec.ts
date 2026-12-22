import { hasShareFrom, monthName, shareInForce, shareLines, shareText, splitSummary } from './billing-share';
import { dividedStatement, statement } from '../../testing/statement.fixture';
import { BillingShare } from '../models/guardian.model';

const share = (from_month: string, value: number, kind: BillingShare['kind'] = 'percent'): BillingShare =>
  ({ from_month, kind, value });

describe('billing-share', () => {
  it('names a month', () => {
    expect(monthName('2027-02')).toBe('February 2027');
    expect(monthName('2026-12')).toBe('December 2026');
  });

  describe('shareInForce', () => {
    it('is the latest share not after the month', () => {
      const shares = [share('2026-10', 50), share('2027-02', 25), share('2026-12', 40)];
      expect(shareInForce(shares, '2026-09')).toBeNull();
      expect(shareInForce(shares, '2026-10')).toEqual(share('2026-10', 50));
      expect(shareInForce(shares, '2027-01')).toEqual(share('2026-12', 40));
      expect(shareInForce(shares, '2027-06')).toEqual(share('2027-02', 25));
    });

    it('is nothing once a share was ended with 0, and for someone without shares', () => {
      expect(shareInForce([share('2026-10', 50), share('2026-12', 0)], '2026-12')).toBeNull();
      expect(shareInForce(undefined, '2026-12')).toBeNull();
      expect(shareInForce([], '2026-12')).toBeNull();
    });
  });

  it('hasShareFrom is true for a share now or in a later month, never for an ended one', () => {
    expect(hasShareFrom([share('2026-10', 50)], '2026-12')).toBe(true);
    expect(hasShareFrom([share('2027-02', 50)], '2026-12')).toBe(true);
    expect(hasShareFrom([share('2026-10', 50), share('2026-12', 0)], '2026-12')).toBe(false);
    expect(hasShareFrom([share('2026-10', 50), share('2027-01', 0)], '2026-12')).toBe(true);
    expect(hasShareFrom([share('2027-01', 0)], '2026-12')).toBe(false);
    expect(hasShareFrom(undefined, '2026-12')).toBe(false);
  });

  it('words a percentage, a monthly amount and no share', () => {
    expect(shareText(share('2026-12', 50))).toBe('50% of the bill');
    expect(shareText(share('2026-12', 33.33))).toBe('33.33% of the bill');
    expect(shareText(share('2026-12', 200, 'fixed'))).toBe('$200.00 a month');
    expect(shareText(share('2026-12', 0))).toBe('no part of the bill');
    expect(shareText(null)).toBe('no part of the bill');
  });

  describe('shareLines', () => {
    it('says so when someone pays nothing', () => {
      expect(shareLines(undefined, '2026-12')).toEqual(['Pays no part of the bill']);
      expect(shareLines([share('2026-10', 50), share('2026-11', 0)], '2026-12')).toEqual(['Pays no part of the bill']);
    });

    it('gives the share in force', () => {
      expect(shareLines([share('2026-10', 50)], '2026-12')).toEqual(['Pays 50% of the bill']);
      expect(shareLines([share('2026-12', 150, 'fixed')], '2026-12')).toEqual(['Pays $150.00 a month']);
    });

    it('lists every planned change after it, soonest first', () => {
      expect(shareLines([share('2027-04', 0), share('2026-10', 50), share('2027-02', 25)], '2026-12')).toEqual([
        'Pays 50% of the bill',
        'From February 2027: 25% of the bill',
        'From April 2027: no part of the bill',
      ]);
      expect(shareLines([share('2027-01', 100, 'fixed')], '2026-12')).toEqual([
        'Pays no part of the bill',
        'From January 2027: $100.00 a month',
      ]);
    });
  });

  it('sums up who pays what of a divided bill', () => {
    expect(splitSummary(dividedStatement())).toBe('Jordan Reed pays 25% of the bill; Casey Lee pays the rest');
    expect(splitSummary(dividedStatement({
      payers: [
        { contact_id: 'c-2', name: 'Jordan Reed', kind: 'fixed', value: 100 },
        { contact_id: 'c-3', name: 'Sam Roe', kind: 'percent', value: 10 },
      ],
    }))).toBe('Jordan Reed pays $100.00 a month; Sam Roe pays 10% of the bill; Casey Lee pays the rest');
    expect(splitSummary(statement())).toBe('');
    expect(splitSummary(statement({ payers: [] }))).toBe('');
    expect(splitSummary(undefined)).toBe('');
  });
});
