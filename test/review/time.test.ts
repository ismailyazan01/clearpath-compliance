import { describe, expect, it } from 'vitest';
import { emptyState } from '../../src/review/demo/seed.js';
import { composeCopy } from '../../src/review/demo/copy.js';
import { businessDate, businessHour, businessTime, isTimeZone } from '../../src/review/time.js';
import * as wf from '../../src/review/workflow.js';
import { human, ref } from './helpers.js';

const TZ = 'America/Chicago';

describe('business dates', () => {
  it('counts the date on the company clock, not in UTC', () => {
    // 9:12 PM Pacific on Dec 19 is 11:12 PM in Austin and already Dec 20 in UTC.
    expect(businessDate('2026-12-20T05:12:00.000Z', TZ)).toBe('2026-12-19');
    expect(businessDate('2026-12-20T06:30:00.000Z', TZ)).toBe('2026-12-20');
    expect(businessDate('2026-12-19', TZ)).toBe('2026-12-19');
  });

  it('turns a wall-clock time into an instant, through daylight saving', () => {
    expect(businessTime('2026-12-18', 9, 0, TZ)).toBe('2026-12-18T15:00:00.000Z');
    expect(businessTime('2026-07-01', 9, 0, TZ)).toBe('2026-07-01T14:00:00.000Z');
    expect(businessDate(businessTime('2026-03-08', 23, 30, TZ), TZ)).toBe('2026-03-08');
    expect(businessHour(businessTime('2026-11-01', 17, 45, TZ), TZ)).toBe(17);
  });

  it('only accepts real time zone names', () => {
    expect(isTimeZone(TZ)).toBe(true);
    expect(isTimeZone('Mars/Olympus')).toBe(false);
  });

  it('starts the SLA from the business date of a late-evening submission', () => {
    const s = emptyState('2026-12-14T15:00:00.000Z', ref);
    // Thursday Dec 17, 11 PM in Austin: Friday in UTC. Three business days from Thursday is Tuesday.
    const ctx: wf.Ctx = { ref, human, now: '2026-12-18T05:00:00.000Z' };
    const copy = composeCopy({ product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', defects: [], features: [], hidden: [], variant: 0 }, ref, '2026-12-17');
    const it = wf.submit(s, ctx, 'u-jortiz', { draft: { title: 'Late submission', product: 'personal_loan', offerType: 'prequalification', channel: 'paid_social', platform: 'Meta', landingPageUrl: 'https://www.clearpath.example/late', targetLaunch: '2027-01-15', copy } });
    expect(wf.businessToday(s, ctx)).toBe('2026-12-17');
    expect(it.dueBy).toBe('2026-12-22');
    expect(wf.latest(it)!.precheck.ruleDate).toBe('2026-12-17');
  });

  it('rejects an unknown time zone in settings', () => {
    const s = emptyState('2026-12-14T15:00:00.000Z', ref);
    const ctx: wf.Ctx = { ref, human, now: '2026-12-14T16:00:00.000Z' };
    expect(() => wf.updateSettings(s, ctx, 'u-mchen', { timeZone: 'Mars/Olympus' })).toThrow(/time zone/i);
    wf.updateSettings(s, ctx, 'u-mchen', { timeZone: 'America/New_York' });
    expect(s.settings.timeZone).toBe('America/New_York');
  });
});
