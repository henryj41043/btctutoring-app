import { Contact } from '../models/contact.model';
import { withFamily } from './family';

const main = { id: 'm', first_name: 'Ada', last_name: 'Byron', status: 'MIA', service: 'Tutoring' } as Contact;

describe('withFamily', () => {
  it('gives an extra parent the family name and the family status', () => {
    const extra = { id: 'x', first_name: 'Will', family_id: 'm', status: 'Active Client' } as Contact;
    expect(withFamily([extra, main])).toEqual([
      { ...extra, status: 'MIA', family_name: 'Ada Byron' },
      main,
    ]);
  });

  it('leaves everyone else exactly as they are', () => {
    const lost = { id: 'x', family_id: 'gone', status: 'MIA' } as Contact;
    const rows = withFamily([main, lost]);
    expect(rows[0]).toBe(main);
    expect(rows[1]).toBe(lost);
  });
});
