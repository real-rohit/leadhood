import { approvalMessage, dealNoFrom, parseApprovalReply } from './approval-reply.util.js';

describe('parseApprovalReply', () => {
  it.each(['ok', 'OK', 'Yes', 'haan', 'approve', 'ok ji', 'Okay!'])('approves "%s"', (t) => {
    expect(parseApprovalReply(t)?.decision).toBe('approve');
  });

  it.each(['no', 'NO', 'nahi', 'reject', 'no thanks'])('rejects "%s"', (t) => {
    expect(parseApprovalReply(t)?.decision).toBe('reject');
  });

  it('reads counter <n> and a bare number', () => {
    expect(parseApprovalReply('counter 176')).toEqual({ decision: 'counter', counter: 176 });
    expect(parseApprovalReply('Counter: ₹1,760')).toEqual({ decision: 'counter', counter: 1760 });
    expect(parseApprovalReply('176')).toEqual({ decision: 'counter', counter: 176 });
    expect(parseApprovalReply('172.5')).toEqual({ decision: 'counter', counter: 172.5 });
  });

  it('takes the deal number from the reply or the quoted message', () => {
    expect(parseApprovalReply('#212 ok')).toEqual({ decision: 'approve', dealNo: 212 });
    expect(parseApprovalReply('ok', 'Deal #45 · Alaska White')).toEqual({ decision: 'approve', dealNo: 45 });
    expect(dealNoFrom('nothing', 'Deal #9 x')).toBe(9);
  });

  it('ignores chat that is not a decision', () => {
    expect(parseApprovalReply('what is the margin on this one?')).toBeNull();
    expect(parseApprovalReply('')).toBeNull();
    expect(parseApprovalReply('counter abc')).toBeNull();
    expect(parseApprovalReply('0')).toBeNull();
    expect(parseApprovalReply('okay but call the vendor first please')).toBeNull();
  });
});

describe('approvalMessage', () => {
  it('ends with the reply options', () => {
    expect(approvalMessage('Deal #212 · margin ₹17 (min ₹20).', { allowCounter: true })).toBe(
      'Deal #212 · margin ₹17 (min ₹20). Approve? Reply: OK / NO / counter <rate>',
    );
    expect(approvalMessage('Deal #1 · QC match 62%', { allowCounter: false })).toBe('Deal #1 · QC match 62%. Approve? Reply: OK / NO');
  });
});
