import {FormBuilder} from '@angular/forms';
import {availabilityProblem, buildTimeOptions, createAvailabilityGroup, END_OF_DAY} from './availability-forms';
import {Weekday} from '../enums/weekday.enum';

describe('availability-forms', () => {
  describe('buildTimeOptions', () => {
    it('spans 6:00 AM to 11:30 PM in 30-minute steps, then the end of the day', () => {
      const options = buildTimeOptions();
      expect(options).toHaveLength(37);
      expect(options[0]).toEqual({value: '06:00', label: '6:00 AM'});
      expect(options.at(-2)).toEqual({value: '23:30', label: '11:30 PM'});
      expect(options.at(-1)).toEqual({value: END_OF_DAY, label: '11:59 PM'});
      expect(END_OF_DAY).toBe('23:59');
      expect(options.find(o => o.value === '22:00')!.label).toBe('10:00 PM');
      // Values stay in ascending order (the list is shown as built).
      expect(options.map(o => o.value)).toEqual([...options.map(o => o.value)].sort());
    });

    it('formats noon and half-hours in 12-hour labels', () => {
      const options = buildTimeOptions();
      expect(options.find(o => o.value === '12:00')!.label).toBe('12:00 PM');
      expect(options.find(o => o.value === '13:30')!.label).toBe('1:30 PM');
      expect(options.find(o => o.value === '11:30')!.label).toBe('11:30 AM');
    });
  });

  describe('createAvailabilityGroup', () => {
    const fb = new FormBuilder();

    it('starts empty-but-required for the Add button', () => {
      const group = createAvailabilityGroup(fb);
      expect(group.get('days')!.value).toEqual([]);
      expect(group.get('start_time')!.value).toBe('');
      expect(group.get('end_time')!.value).toBe('');
      expect(group.valid).toBe(false);
    });

    it('prefills an existing block', () => {
      const group = createAvailabilityGroup(fb, {
        days: [Weekday.MONDAY],
        start_time: '09:00',
        end_time: '12:00',
      });
      expect(group.get('days')!.value).toEqual([Weekday.MONDAY]);
      expect(group.get('start_time')!.value).toBe('09:00');
      expect(group.valid).toBe(true);
    });
  });

  describe('availabilityProblem', () => {
    const ok = {days: [Weekday.MONDAY], start_time: '16:00', end_time: '20:00'};

    it('is null for valid blocks and for none at all', () => {
      expect(availabilityProblem([])).toBeNull();
      expect(availabilityProblem([ok, {...ok, start_time: '06:00', end_time: END_OF_DAY}])).toBeNull();
      // One minute is enough.
      expect(availabilityProblem([{...ok, start_time: '16:00', end_time: '16:01'}])).toBeNull();
    });

    it.each([
      ['no days', {...ok, days: []}, 'Availability 2 needs at least one weekday.'],
      ['days missing', {start_time: '16:00', end_time: '20:00'}, 'Availability 2 needs at least one weekday.'],
      ['no start', {...ok, start_time: ''}, 'Availability 2 needs a start and an end time.'],
      ['no end', {...ok, end_time: ''}, 'Availability 2 needs a start and an end time.'],
      ['an end equal to the start', {...ok, end_time: '16:00'}, 'Availability 2 must start before it ends.'],
      ['an end before the start', {...ok, end_time: '09:00'}, 'Availability 2 must start before it ends.'],
    ])('names the block with %s', (_name, bad, message) => {
      expect(availabilityProblem([ok, bad])).toBe(message);
    });

    it('reports the first problem only, and treats a missing block as empty', () => {
      expect(availabilityProblem([{...ok, days: []}, {...ok, end_time: '01:00'}]))
        .toBe('Availability 1 needs at least one weekday.');
      expect(availabilityProblem([undefined as never])).toBe('Availability 1 needs at least one weekday.');
    });
  });
});
