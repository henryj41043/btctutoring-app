import {contactDisplayName, lastNameSortKey, staffFullName} from './contact-name';

describe('contact-name', () => {
  describe('contactDisplayName', () => {
    it('joins the names and falls back to the email', () => {
      expect(contactDisplayName({first_name: 'Ada', last_name: 'Lovelace', email: 'a@x.com'})).toBe('Ada Lovelace');
      expect(contactDisplayName({first_name: 'Ada', last_name: undefined, email: 'a@x.com'})).toBe('Ada');
      expect(contactDisplayName({first_name: '', last_name: '', email: 'a@x.com'})).toBe('a@x.com');
      expect(contactDisplayName({first_name: undefined, last_name: undefined, email: undefined})).toBe('');
    });
  });

  describe('staffFullName', () => {
    it('is "First Last", trimmed, leaving out a missing part', () => {
      expect(staffFullName({first_name: 'Melissa', last_name: 'Barto'})).toBe('Melissa Barto');
      expect(staffFullName({first_name: 'Emily ', last_name: ' Sentman '})).toBe('Emily Sentman');
      expect(staffFullName({first_name: 'Test Tutor', last_name: ''})).toBe('Test Tutor');
      expect(staffFullName({first_name: undefined, last_name: 'Barto'})).toBe('Barto');
      expect(staffFullName({first_name: undefined, last_name: undefined})).toBe('');
      expect(staffFullName({first_name: '  ', last_name: '  '})).toBe('');
    });
  });

  describe('lastNameSortKey', () => {
    it('is "last first", lower-cased and trimmed', () => {
      expect(lastNameSortKey({first_name: 'Melissa', last_name: 'Barto'})).toBe('barto melissa');
      expect(lastNameSortKey({first_name: 'Emily ', last_name: ' Sentman'})).toBe('sentman emily');
      expect(lastNameSortKey({first_name: 'Christian', last_name: 'De Los Santos'})).toBe('de los santos christian');
    });

    it('falls back to the first name, or to nothing', () => {
      expect(lastNameSortKey({first_name: 'Test Tutor', last_name: ''})).toBe('test tutor');
      expect(lastNameSortKey({first_name: undefined, last_name: 'Barto'})).toBe('barto');
      expect(lastNameSortKey({first_name: undefined, last_name: undefined})).toBe('');
    });

    it('orders a shorter last name before a longer one that starts the same', () => {
      const keys = [
        lastNameSortKey({first_name: 'Al', last_name: 'Barton'}),
        lastNameSortKey({first_name: 'Melissa', last_name: 'Barto'}),
      ].sort();
      expect(keys).toEqual(['barto melissa', 'barton al']);
    });
  });
});
