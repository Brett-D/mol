import { describe, expect, it } from 'vitest';
import { meterColor, meterLevel, refill, sendCost, waitMs } from '../src/rate.ts';

describe('send-rate meter', () => {
  it('shows how many messages you can send now, out of 10', () => {
    expect(meterLevel(10, 1)).toBe(10);
    expect(meterLevel(9, 1)).toBe(9);
    expect(meterLevel(4.4, 1)).toBe(4);
    expect(meterLevel(0.3, 1)).toBe(0);
    // A 50% warning makes each message cost 3, so even a full bucket shows only 3 bars.
    expect(sendCost(50)).toBe(3);
    expect(meterLevel(10, sendCost(50))).toBe(3);
  });

  it('colours the bars and refills one token a second', () => {
    expect([meterColor(10), meterColor(5), meterColor(2)]).toEqual(['ok', 'low', 'crit']);
    const r = { tokens: 0.5, cost: 1, at: 1000 };
    expect(refill(r, 3000)).toBe(2.5);
    expect(refill(r, 60_000)).toBe(10);
    expect(waitMs(r, 1000)).toBe(500);
    expect(waitMs(r, 1500)).toBe(0);
  });
});
