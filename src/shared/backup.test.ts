import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { cronOf, PLAN, planOf } from './backup.js';

describe('schedule of the backups', () => {
  it('turns the form into an expression and back', () => {
    for (const [plan, cron] of [
      [PLAN, '0 3 * * *'],
      [{ ...PLAN, every: 'hours', hours: 1 }, '0 * * * *'],
      [{ ...PLAN, every: 'hours', hours: 6 }, '0 */6 * * *'],
      [{ ...PLAN, every: 'week', time: '22:05', weekday: 0 }, '5 22 * * 0'],
      [{ ...PLAN, every: 'month', time: '00:30', day: 28 }, '30 0 28 * *'],
    ] as const) {
      assert.equal(cronOf(plan), cron);
      assert.deepEqual(planOf(cron), plan);
    }
  });
  it('leaves everything else to the expression', () => {
    for (const cron of ['*/5 * * * *', '0 */5 * * *', '0 3 31 * *', '0 3 1 * 1', '30 2 * * 1-5', '0 24 * * *', '']) assert.equal(planOf(cron), null, cron);
  });
});
