import {
  addressedNamesIn,
  findRateConflict,
  findWrongAddressedName,
  rateQuotesIn,
} from './reply-consistency.util.js';

describe('reply-consistency (audit R6)', () => {
  describe('wrong name', () => {
    const kamlesh = {
      trustedNames: ['Kamlesh Kumar Goyal'],
      customerText: 'Botticino ka rate batao\nphoto bhejo',
      ownNames: ['Priya', 'Stone eXpert'],
    };

    it('blocks "Dinesh ji" sent to Kamlesh (prod case)', () => {
      const hit = findWrongAddressedName({
        ...kamlesh,
        reply:
          'Ji Dinesh ji, Botticino ka naam Bottochino hai, yeh Italian marble ka beige shade hai. Block 294 ka rate ₹270 per sqft hai.',
      });
      expect(hit).toEqual({ name: 'Dinesh', expected: 'Kamlesh Kumar Goyal' });
    });

    it('blocks a greeting with another name', () => {
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Hi Dinesh, here are the options.',
        })?.name,
      ).toBe('Dinesh');
    });

    it("passes the lead's own name, first name only or full", () => {
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Kamlesh ji, photo bhej rahi hoon.',
        }),
      ).toBeNull();
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Namaste Kamlesh Kumar ji! Rate ₹270 hai.',
        }),
      ).toBeNull();
    });

    it('passes a name the customer typed themselves', () => {
      expect(
        findWrongAddressedName({
          ...kamlesh,
          customerText: 'main Ramesh bol raha hoon, Kamlesh ka bhai',
          reply: 'Ramesh ji, zaroor.',
        }),
      ).toBeNull();
    });

    it('does not read titles, greetings or a team mention as a name', () => {
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Ji sir, photo bhej rahi hoon.',
        }),
      ).toBeNull();
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Sardar ji, rate ₹270 hai.',
        }),
      ).toBeNull();
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Thank you! Rahul ji aapko call karenge.',
        }),
      ).toBeNull();
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Haan ji, Botticino available hai.',
        }),
      ).toBeNull();
      expect(
        findWrongAddressedName({ ...kamlesh, reply: 'Priya, Stone eXpert.' }),
      ).toBeNull();
    });

    it('a clean draft passes', () => {
      expect(
        findWrongAddressedName({
          ...kamlesh,
          reply: 'Botticino 18mm mein available hai. Aapko kitna sqft chahiye?',
        }),
      ).toBeNull();
    });

    it('finds addressed names at the start of each line', () => {
      expect(addressedNamesIn('Theek hai.\nSuresh ji, ye dekhiye.')).toEqual([
        'Suresh',
      ]);
    });
  });

  describe('rate conflict', () => {
    const lellaEarlier =
      'Ji Lella Srinivasarao ji, 750 sq ft aur Chirala note kar liya. Makrana White ka exact lot abhi list mein nahi hai, par Venatino White isse milta-julta hai, halka grey veining wala white. Indian marble white ka range ₹95 se ₹150 per sqft tak hai. Aapko material kab tak site par chahiye?';
    const lellaNow =
      'Lella Srinivasarao ji, Venatino White (Block 5/1489, 18 mm) is ₹185 per sqft ex-factory Kishangarh, and we have 12 lots of it in stock.';

    it('blocks a rate outside the range given earlier (Lella prod case)', () => {
      const hit = findRateConflict({
        reply: lellaNow,
        earlierReplies: [lellaEarlier],
        customerText: '750 sqft chahiye Chirala ke liye',
        ignoreWords: ['Lella Srinivasarao'],
      });
      expect(hit).toEqual({
        product: 'venatino white',
        earlier: '₹95 se ₹150',
        now: '₹185',
      });
    });

    it('blocks a changed rate for the same product', () => {
      const hit = findRateConflict({
        reply: 'Burberry Beige ₹270 per sqft hai.',
        earlierReplies: ['Burberry Beige (₹285/sqft, 16mm) bahut elegant hai.'],
        customerText: 'beige dikhao',
      });
      expect(hit?.product).toBe('burberry beige');
    });

    it('blocks two different rates for the same product in one reply', () => {
      expect(
        findRateConflict({
          reply:
            'Venatino White ₹185 per sqft hai. Venatino White ka rate ₹160 per sqft bhi ho sakta hai.',
          earlierReplies: [],
          customerText: '',
        }),
      ).not.toBeNull();
    });

    it('passes different blocks, different products and a rate inside the range', () => {
      const none = (reply: string, earlierReplies: string[] = []) =>
        findRateConflict({ reply, earlierReplies, customerText: '' });
      expect(
        none(
          'Botticino Block 294 ka rate ₹270 per sqft hai aur Block 291 ka ₹225 per sqft hai.',
        ),
      ).toBeNull();
      expect(
        none(
          'Venatino White ₹185 per sqft aur Makrana White ₹400 per sqft hai.',
        ),
      ).toBeNull();
      expect(
        none('Venatino White ₹120 per sqft hai.', [lellaEarlier]),
      ).toBeNull();
      expect(
        none('Burberry Beige ₹285 per sqft hai.', [
          'Burberry Beige ₹285/sqft hai.',
        ]),
      ).toBeNull();
    });

    it('passes a figure the customer named (negotiation)', () => {
      expect(
        findRateConflict({
          reply: 'Venatino White ₹160 per sqft final hai, team confirm karegi.',
          earlierReplies: ['Venatino White ₹185 per sqft hai.'],
          customerText: '160 kar do',
        }),
      ).toBeNull();
    });

    it('a clean draft (no rates) passes', () => {
      expect(
        findRateConflict({
          reply: 'Aapko kitna sqft chahiye?',
          earlierReplies: [lellaEarlier],
          customerText: '',
        }),
      ).toBeNull();
    });

    it('reads ranges and product words', () => {
      const [q] = rateQuotesIn(
        'Indian marble white ka range ₹95 se ₹150 per sqft tak hai.',
      );
      expect(q).toMatchObject({ terms: ['white'], min: 95, max: 150 });
    });
  });
});
