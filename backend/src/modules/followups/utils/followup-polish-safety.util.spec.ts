import {
  hasCommitmentClaim,
  introducesUnplannedCommitment,
} from './followup-polish-safety.util.js';

describe('followup-polish-safety.util', () => {
  describe('hasCommitmentClaim', () => {
    it('detects English booking confirmations', () => {
      expect(
        hasCommitmentClaim(
          "Great! I've booked the Agora Beige for you at ₹265 per sqft.",
        ),
      ).toBe(true);
      expect(
        hasCommitmentClaim('Booking confirmed — we reserved it for you.'),
      ).toBe(true);
    });

    it('detects Hinglish booking claims', () => {
      expect(hasCommitmentClaim('Maine book kar diya sir 265 pe.')).toBe(true);
      expect(hasCommitmentClaim('Booking ho gayi aapki.')).toBe(true);
    });

    it('allows normal nudges and rate offers', () => {
      expect(
        hasCommitmentClaim('Hi! Just checking in — any questions?'),
      ).toBe(false);
      expect(
        hasCommitmentClaim(
          'Dealer promotional rate is ₹265 per sqft for immediate booking. Let me know if you would like to proceed.',
        ),
      ).toBe(false);
    });
  });

  describe('introducesUnplannedCommitment', () => {
    it('flags polish inventing a booking from a generic nudge', () => {
      expect(
        introducesUnplannedCommitment(
          'Hi! Just checking in — did you have any questions I can help with? 😊',
          "Great! I've booked the Agora Beige for you at ₹265 per sqft.",
        ),
      ).toBe(true);
    });

    it('allows polish when planned message already had the commitment', () => {
      expect(
        introducesUnplannedCommitment(
          "I've booked the slab for you — sharing photo.",
          "I've booked Agora Beige for you. Sharing one option.",
        ),
      ).toBe(false);
    });

    it('allows polish that stays a nudge', () => {
      expect(
        introducesUnplannedCommitment(
          'Hi! Just checking in — any questions?',
          'Hi — circling back on Agora Beige. Any questions?',
        ),
      ).toBe(false);
    });
  });
});
