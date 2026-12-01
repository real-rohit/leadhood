import { weeklyReportText } from './social-weekly-report.service.js';

describe('weeklyReportText', () => {
  it('writes a short report with every count', () => {
    const text = weeklyReportText(
      {
        from: new Date('2026-10-26T03:30:00Z'),
        to: new Date('2026-11-02T03:30:00Z'),
        posts: { published: 5, byChannel: { instagram: 3, facebook: 2 }, enquiries: 4 },
        bestPost: { caption: 'Italian marble in stock now', enquiries: 3, reach: 900 },
        status: { posted: 12, replies: 8, asks: 2, leads: 2 },
        comments: { total: 6, leads: 1 },
      },
      'Shree Ram Stone',
      'Asia/Kolkata',
      'https://ventaiq.si/dashboard/social?tab=performance',
    );
    expect(text).toContain('Shree Ram Stone');
    expect(text).toContain('5 published (Instagram 3, Facebook 2) · 4 enquiries');
    expect(text).toContain('Best post: "Italian marble in stock now" · 3 enquiries');
    expect(text).toContain('12 posted · 8 replies · 2 asked rate/details');
    expect(text).toContain('Enquiries from social in all: 7');
  });
});
