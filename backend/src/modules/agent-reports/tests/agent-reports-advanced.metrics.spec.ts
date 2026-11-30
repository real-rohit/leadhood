import {
  applyActivityTypeCounts,
  applyPhoneCallLedgerCounts,
  finalizeCallHierarchy,
  emptyActivityKpis,
  emptyAdvancedMetrics,
  enumerateHeatmapBuckets,
  istDate,
  istHour,
  istHourKey,
  istInclusiveDayRange,
  istWeekMonday,
  mergeActivityByDay,
  mergeAdvancedMetricsInto,
  pct,
  pctCapped,
  resolveChannel,
  resolveHeatmapGranularity,
  taskTypeBucket,
  aggregateWorkTargetsByMetric,
  applyDailyWorkTargetToHeatmap,
  activityOccurredAtSql,
  asTimestamptz,
  callOccurredAtSql,
  callDurationAtLeastSql,
  callDurationSecondsSql,
  minSecondsForDurationBucket,
  emptyHeatmapBucket,
  goalFromWorkTargetRow,
  heatmapBucketToUtcRange,
  ACTIVITY_DETAIL_METRICS,
} from '../agent-reports-advanced.metrics.js';

describe('agent-reports-advanced.metrics', () => {
  it('pct returns null for zero denominator', () => {
    expect(pct(1, 0)).toBeNull();
    expect(pct(3, 10)).toBe(30);
  });

  it('exports call occurred-at SQL helpers', () => {
    expect(typeof activityOccurredAtSql).toBe('function');
    expect(typeof callOccurredAtSql).toBe('function');
    expect(activityOccurredAtSql()).toBeTruthy();
    expect(callOccurredAtSql()).toBeTruthy();
  });

  it('maps duration buckets to minimum seconds', () => {
    expect(minSecondsForDurationBucket(undefined)).toBeNull();
    expect(minSecondsForDurationBucket('all')).toBeNull();
    expect(minSecondsForDurationBucket('nope')).toBeNull();
    expect(minSecondsForDurationBucket('gte30')).toBe(30);
    expect(minSecondsForDurationBucket('gte60')).toBe(60);
    expect(minSecondsForDurationBucket('gte120')).toBe(120);
    expect(minSecondsForDurationBucket('gte300')).toBe(300);
    expect(callDurationSecondsSql()).toBeTruthy();
    expect(callDurationAtLeastSql(60)).toBeTruthy();
  });

  it('includes Calls dashboard drill metrics', () => {
    expect(ACTIVITY_DETAIL_METRICS).toEqual(
      expect.arrayContaining([
        'calls',
        'unique_call_leads',
        'incoming_calls',
        'outgoing_calls',
        'connected_calls',
        'not_connected_calls',
        'unique_phones',
        'call_recordings',
        'non_crm_calls',
      ]),
    );
  });

  it('asTimestamptz binds ISO8601, not Date.toString()', () => {
    const d = new Date('2026-09-08T18:30:00.000Z');
    const serialized = JSON.stringify(asTimestamptz(d));
    expect(serialized).toContain('2026-09-08T18:30:00.000Z');
    expect(serialized).not.toContain('Tue Sep 08');
    expect(serialized).toContain('timestamptz');
  });

  it('pctCapped limits percentage', () => {
    expect(pctCapped(5, 2)).toBe(100);
    expect(pctCapped(1, 4)).toBe(25);
  });

  it('mergeAdvancedMetricsInto sums counters', () => {
    const target = emptyAdvancedMetrics();
    const source = emptyAdvancedMetrics();
    source.reassignmentCount = 2;
    source.channelTouches.whatsapp = 3;
    source.peakHours[10] = 4;
    source.escalationsAssignedCount = 5;
    source.escalationsCompletedCount = 2;
    source.escalationsPendingCount = 3;
    source.activityByDay['2026-07-10'] = 7;
    mergeAdvancedMetricsInto(target, source);
    expect(target.reassignmentCount).toBe(2);
    expect(target.channelTouches.whatsapp).toBe(3);
    expect(target.peakHours[10]).toBe(4);
    expect(target.escalationsAssignedCount).toBe(5);
    expect(target.escalationsCompletedCount).toBe(2);
    expect(target.escalationsPendingCount).toBe(3);
    expect(target.activityByDay['2026-07-10']).toBe(7);
  });

  it('mergeActivityByDay sums day buckets', () => {
    expect(
      mergeActivityByDay({ '2026-07-10': 2 }, { '2026-07-10': 3, '2026-07-11': 1 }),
    ).toEqual({ '2026-07-10': 5, '2026-07-11': 1 });
  });

  it('resolveChannel maps channels', () => {
    expect(resolveChannel('instagram')).toBe('instagram');
    expect(resolveChannel('whatsapp')).toBe('whatsapp');
    expect(resolveChannel(null)).toBe('whatsapp');
  });

  it('taskTypeBucket groups task types', () => {
    expect(taskTypeBucket('escalation_follow_up')).toBe('escalation_follow_up');
    expect(taskTypeBucket('human_owned_follow_up')).toBe('human_owned_follow_up');
    expect(taskTypeBucket('other')).toBe('other');
  });

  it('emptyAdvancedMetrics has 24 peak hours and empty activityByDay', () => {
    const empty = emptyAdvancedMetrics();
    expect(empty.peakHours).toHaveLength(24);
    expect(empty.activityByDay).toEqual({});
    expect(empty.escalationsAssignedCount).toBe(0);
  });

  it('istHour returns 0-23', () => {
    const h = istHour('2026-07-07T18:30:00.000Z');
    expect(h).toBeGreaterThanOrEqual(0);
    expect(h).toBeLessThanOrEqual(23);
  });

  it('istDate returns YYYY-MM-DD in IST', () => {
    // 2026-07-07 18:30 UTC = 2026-07-08 00:00 IST
    expect(istDate('2026-07-07T18:30:00.000Z')).toBe('2026-07-08');
  });

  it('resolveHeatmapGranularity follows range length and override', () => {
    const from = new Date('2026-09-04T00:00:00+05:30');
    expect(
      resolveHeatmapGranularity(from, new Date('2026-09-04T14:00:00+05:30')),
    ).toBe('hourly');
    expect(
      resolveHeatmapGranularity(from, new Date('2026-09-07T00:00:00+05:30')),
    ).toBe('daily');
    expect(
      resolveHeatmapGranularity(from, new Date('2026-09-20T00:00:00+05:30')),
    ).toBe('weekly');
    expect(
      resolveHeatmapGranularity(from, new Date('2026-10-10T00:00:00+05:30')),
    ).toBe('monthly');
    expect(
      resolveHeatmapGranularity(
        from,
        new Date('2026-10-10T00:00:00+05:30'),
        'hourly',
      ),
    ).toBe('monthly');
    expect(
      resolveHeatmapGranularity(
        from,
        new Date('2026-09-04T20:00:00+05:30'),
        'hourly',
      ),
    ).toBe('hourly');
  });

  it('istWeekMonday returns ISO Monday in IST', () => {
    expect(istWeekMonday('2026-09-04')).toBe('2026-08-31');
    expect(istWeekMonday('2026-08-31')).toBe('2026-08-31');
  });

  it('enumerateHeatmapBuckets hourly crosses IST midnight', () => {
    const from = new Date('2026-09-03T23:30:00+05:30');
    const to = new Date('2026-09-04T01:15:00+05:30');
    expect(enumerateHeatmapBuckets(from, to, 'hourly')).toEqual([
      '2026-09-03T23:00',
      '2026-09-04T00:00',
      '2026-09-04T01:00',
    ]);
    expect(istHourKey(from)).toBe('2026-09-03T23:00');
  });

  it('enumerateHeatmapBuckets weekly includes the Monday of a partial week', () => {
    const from = new Date('2026-09-02T10:00:00+05:30'); // Wednesday
    const to = new Date('2026-09-10T10:00:00+05:30');
    expect(enumerateHeatmapBuckets(from, to, 'weekly')).toEqual([
      '2026-08-31',
      '2026-09-07',
    ]);
  });

  it('applyPhoneCallLedgerCounts + finalize keeps call rows adding up', () => {
    const kpis = emptyActivityKpis();
    applyActivityTypeCounts(kpis, 'call', 6, 4);
    applyPhoneCallLedgerCounts(kpis, {
      isCrm: true,
      direction: 'outgoing',
      total: 4,
    });
    applyPhoneCallLedgerCounts(kpis, {
      isCrm: true,
      direction: 'incoming',
      total: 2,
    });
    applyPhoneCallLedgerCounts(kpis, {
      isCrm: false,
      direction: 'outgoing',
      total: 3,
    });
    applyPhoneCallLedgerCounts(kpis, {
      isCrm: false,
      direction: 'unknown',
      total: 1,
    });
    finalizeCallHierarchy(kpis);
    expect(kpis.callsCount).toBe(10);
    expect(kpis.crmCallsCount).toBe(6);
    expect(kpis.crmIncomingCallsCount).toBe(2);
    expect(kpis.crmOutgoingCallsCount).toBe(4);
    expect(kpis.nonCrmCallsCount).toBe(4);
    expect(kpis.nonCrmOutgoingCallsCount).toBe(4);
    expect(kpis.nonCrmIncomingCallsCount).toBe(0);
    expect(kpis.crmCallsCount + kpis.nonCrmCallsCount).toBe(kpis.callsCount);
    expect(kpis.crmIncomingCallsCount + kpis.crmOutgoingCallsCount).toBe(
      kpis.crmCallsCount,
    );
    expect(
      kpis.nonCrmIncomingCallsCount + kpis.nonCrmOutgoingCallsCount,
    ).toBe(kpis.nonCrmCallsCount);
  });

  it('heatmap call hierarchy matches disjoint CRM activities + non-CRM ledger', () => {
    const week = emptyActivityKpis();
    applyActivityTypeCounts(week, 'call', 31, 25);
    applyPhoneCallLedgerCounts(week, {
      isCrm: false,
      direction: 'unknown',
      total: 46,
    });
    finalizeCallHierarchy(week);
    expect(week.callsCount).toBe(77);
    expect(week.crmCallsCount).toBe(31);
    expect(week.nonCrmCallsCount).toBe(46);
    expect(week.crmOutgoingCallsCount).toBe(31);
    expect(week.nonCrmOutgoingCallsCount).toBe(46);
    expect(week.uniqueCallLeadsCount).toBe(25);
  });

  it('does not drop historical CRM calls that are missing from the ledger', () => {
    const week = emptyActivityKpis();
    applyActivityTypeCounts(week, 'call', 113, 40);
    applyPhoneCallLedgerCounts(week, {
      isCrm: true,
      direction: 'unknown',
      total: 16,
    });
    finalizeCallHierarchy(week);
    expect(week.callsCount).toBe(113);
    expect(week.crmCallsCount).toBe(113);
    expect(week.nonCrmCallsCount).toBe(0);
    expect(week.crmOutgoingCallsCount).toBe(113);
  });

  it('folds unknown CRM ledger rows into outgoing without double-counting', () => {
    const week = emptyActivityKpis();
    applyActivityTypeCounts(week, 'call', 60, 24);
    applyPhoneCallLedgerCounts(week, { isCrm: true, direction: 'incoming', total: 6 });
    applyPhoneCallLedgerCounts(week, { isCrm: true, direction: 'outgoing', total: 8 });
    applyPhoneCallLedgerCounts(week, { isCrm: true, direction: 'unknown', total: 21 });
    applyPhoneCallLedgerCounts(week, { isCrm: false, direction: 'incoming', total: 6 });
    applyPhoneCallLedgerCounts(week, { isCrm: false, direction: 'outgoing', total: 3 });
    applyPhoneCallLedgerCounts(week, { isCrm: false, direction: 'unknown', total: 14 });
    finalizeCallHierarchy(week);
    expect(week.crmCallsCount).toBe(60);
    expect(week.nonCrmCallsCount).toBe(23);
    expect(week.callsCount).toBe(83);
    expect(week.crmIncomingCallsCount).toBe(6);
    expect(week.crmOutgoingCallsCount).toBe(54);
    expect(week.nonCrmIncomingCallsCount).toBe(6);
    expect(week.nonCrmOutgoingCallsCount).toBe(17);
  });

  it('applyActivityTypeCounts maps call / stage / type / note', () => {
    const kpis = emptyActivityKpis();
    applyActivityTypeCounts(kpis, 'call', 5, 3);
    applyActivityTypeCounts(kpis, 'stage_change', 2, 2);
    applyActivityTypeCounts(kpis, 'lead_type_change', 1, 1);
    applyActivityTypeCounts(kpis, 'label_change', 3, 2);
    applyActivityTypeCounts(kpis, 'note_added', 4, 2);
    expect(kpis.crmCallsCount).toBe(5);
    expect(kpis.uniqueCallLeadsCount).toBe(3);
    expect(kpis.stageChangesCount).toBe(2);
    expect(kpis.leadTypeChangesCount).toBe(1);
    expect(kpis.uniqueLeadTypeChangeLeadsCount).toBe(1);
    expect(kpis.tagChangesCount).toBe(3);
    expect(kpis.uniqueTagLeadsCount).toBe(2);
    expect(kpis.notesAddedCount).toBe(4);
    expect(kpis.uniqueNoteLeadsCount).toBe(0);
  });

  it('istInclusiveDayRange uses IST days covered by [from, to)', () => {
    expect(
      istInclusiveDayRange(
        new Date('2026-08-21T00:00:00+05:30'),
        new Date('2026-09-04T15:40:00+05:30'),
      ),
    ).toEqual({ start: '2026-08-21', end: '2026-09-04' });
  });

  it('aggregateWorkTargetsByMetric sums daily commits across the range', () => {
    const summed = aggregateWorkTargetsByMetric([
      {
        userId: 'priyanka',
        metric: 'calls',
        periodType: 'day',
        periodStart: '2026-09-02',
        committedValue: 50,
        assignedValue: 0,
        targetValue: 50,
      },
      {
        userId: 'priyanka',
        metric: 'calls',
        periodType: 'day',
        periodStart: '2026-09-03',
        committedValue: 45,
        assignedValue: 0,
        targetValue: 45,
      },
      {
        userId: 'priyanka',
        metric: 'tasks_completed',
        periodType: 'day',
        periodStart: '2026-09-03',
        committedValue: 0,
        assignedValue: 0,
        targetValue: 0,
      },
    ]);
    expect(summed.calls.target).toBe(95);
    expect(summed.calls.committed).toBe(95);
    expect(summed.calls.assigned).toBe(0);
    expect(summed.tasks_completed.target).toBe(0);
  });

  it('aggregateWorkTargetsByMetric prefers daily commits over a weekly row', () => {
    const summed = aggregateWorkTargetsByMetric([
      {
        userId: 'a',
        metric: 'calls',
        periodType: 'week',
        periodStart: '2026-08-31',
        committedValue: 200,
        assignedValue: 0,
        targetValue: 200,
      },
      {
        userId: 'a',
        metric: 'calls',
        periodType: 'day',
        periodStart: '2026-09-02',
        committedValue: 50,
        assignedValue: 0,
        targetValue: 50,
      },
    ]);
    expect(summed.calls.committed).toBe(50);
    expect(summed.calls.target).toBe(50);
  });

  it('goalFromWorkTargetRow uses commit only and ignores work given', () => {
    expect(
      goalFromWorkTargetRow({
        assignedValue: 45,
        committedValue: 645,
        targetValue: 45,
      }),
    ).toBe(645);
    expect(
      goalFromWorkTargetRow({
        assignedValue: 45,
        committedValue: 0,
        targetValue: 45,
      }),
    ).toBe(0);
  });

  it('aggregateWorkTargetsByMetric uses agent commit as the goal, not work given', () => {
    const summed = aggregateWorkTargetsByMetric([
      {
        userId: 'a',
        metric: 'calls',
        periodType: 'day',
        periodStart: '2026-09-02',
        committedValue: 50,
        assignedValue: 0,
        targetValue: 50,
      },
      {
        userId: 'a',
        metric: 'calls',
        periodType: 'week',
        periodStart: '2026-08-31',
        committedValue: 0,
        assignedValue: 80,
        targetValue: 80,
      },
    ]);
    expect(summed.calls.committed).toBe(50);
    expect(summed.calls.assigned).toBe(80);
    expect(summed.calls.target).toBe(50);
  });

  it('applyDailyWorkTargetToHeatmap sums call targets into weekly buckets', () => {
    const buckets = [
      emptyHeatmapBucket('2026-08-24'),
      emptyHeatmapBucket('2026-08-31'),
    ];
    applyDailyWorkTargetToHeatmap(buckets, 'weekly', '2026-09-02', 'calls', 50);
    applyDailyWorkTargetToHeatmap(buckets, 'weekly', '2026-09-03', 'calls', 45);
    applyDailyWorkTargetToHeatmap(
      buckets,
      'weekly',
      '2026-09-03',
      'tasks_completed',
      10,
    );
    expect(buckets[0].callTarget).toBe(0);
    expect(buckets[1].callTarget).toBe(95);
    expect(buckets[1].taskTarget).toBe(10);
  });

  it('heatmapBucketToUtcRange covers IST hourly/daily/weekly/monthly cells', () => {
    const hourly = heatmapBucketToUtcRange('2026-09-06T14:00', 'hourly');
    expect(hourly?.from.toISOString()).toBe('2026-09-06T08:30:00.000Z');
    expect(hourly?.to.toISOString()).toBe('2026-09-06T09:30:00.000Z');

    const daily = heatmapBucketToUtcRange('2026-09-06', 'daily');
    expect(daily?.from.toISOString()).toBe('2026-09-05T18:30:00.000Z');
    expect(daily?.to.toISOString()).toBe('2026-09-06T18:30:00.000Z');

    const weekly = heatmapBucketToUtcRange('2026-08-31', 'weekly');
    expect(weekly?.from.toISOString()).toBe('2026-08-30T18:30:00.000Z');
    expect(weekly!.to.getTime() - weekly!.from.getTime()).toBe(
      7 * 24 * 60 * 60 * 1000,
    );

    const monthly = heatmapBucketToUtcRange('2026-09', 'monthly');
    expect(monthly?.from.toISOString()).toBe('2026-08-31T18:30:00.000Z');
    expect(monthly?.to.toISOString()).toBe('2026-09-30T18:30:00.000Z');
  });
});
