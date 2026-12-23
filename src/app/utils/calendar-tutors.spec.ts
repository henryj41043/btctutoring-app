import {calendarTutorOptions} from './calendar-tutors';

describe('calendarTutorOptions', () => {
  const seen = new Map([
    ['t-2', 'Will'],
    ['t-1', 'Casey L.'],
    ['t-3', 'Casey R.'],
  ]);

  it('lists by full name, in name order, when the contacts are known', () => {
    expect(calendarTutorOptions(seen, [
      {id: 't-1', first_name: 'Casey', last_name: 'Lee'},
      {id: 't-2', first_name: 'Will', last_name: 'King'},
      {id: 't-3', first_name: 'Casey', last_name: 'Reed'},
      {id: 'c-9', first_name: 'Aaron', last_name: 'Not-a-tutor'},
    ])).toEqual([
      {id: 't-1', label: 'Casey Lee'},
      {id: 't-3', label: 'Casey Reed'},
      {id: 't-2', label: 'Will King'},
    ]);
  });

  it('falls back to the name on the sessions for a tutor whose contact is unknown', () => {
    expect(calendarTutorOptions(seen, [{id: 't-2', first_name: 'Will', last_name: 'King'}])).toEqual([
      {id: 't-1', label: 'Casey L.'},
      {id: 't-3', label: 'Casey R.'},
      {id: 't-2', label: 'Will King'},
    ]);
  });

  it('still lists a tutor nobody has a name for', () => {
    expect(calendarTutorOptions(new Map([['t-x', '']]), [{id: 't-x'}])).toEqual([
      {id: 't-x', label: 'Unnamed tutor'},
    ]);
  });

  it('keeps two tutors with the very same name apart, in a steady order', () => {
    const twins = new Map([['t-b', 'Casey'], ['t-a', 'Casey']]);
    expect(calendarTutorOptions(twins, []).map(o => o.id)).toEqual(['t-a', 't-b']);
  });
});
