import { describe, expect, it } from 'vitest';
import {
  createScrollChromeMachine,
  onChromeTouchStart,
  resetScrollChrome,
  stepScrollChrome,
} from '../lib/scrollChrome';

describe('scrollChrome 2-stage progressive hide/show state machine', () => {
  it('hides bottom nav on first swipe up, then hides header on second swipe up', () => {
    const m = createScrollChromeMachine(0);
    expect(m.stage).toBe(0);

    // Swipe 1 (finger up -> scroll down 80px)
    onChromeTouchStart(m);
    expect(stepScrollChrome(m, { scrollY: 80, maxScrollY: 1200, nowMs: 100, isTouchActive: true })).toBe(1);

    // Continuing the SAME touch swipe must NOT also hide header
    expect(stepScrollChrome(m, { scrollY: 220, maxScrollY: 1200, nowMs: 180, isTouchActive: true })).toBe(1);

    // Swipe 2 (new touchstart, scroll down another 70px)
    onChromeTouchStart(m);
    expect(stepScrollChrome(m, { scrollY: 290, maxScrollY: 1200, nowMs: 400, isTouchActive: true })).toBe(2);
  });

  it('reveals header on first swipe down, then reveals bottom nav on second swipe down', () => {
    const m = createScrollChromeMachine(300);
    m.stage = 2;

    // Swipe 1 (finger down -> scroll up 70px)
    onChromeTouchStart(m);
    expect(stepScrollChrome(m, { scrollY: 230, maxScrollY: 1200, nowMs: 500, isTouchActive: true })).toBe(1);

    // Same touch drag stays at stage 1
    expect(stepScrollChrome(m, { scrollY: 160, maxScrollY: 1200, nowMs: 580, isTouchActive: true })).toBe(1);

    // Swipe 2 (new touchstart -> scroll up another 60px)
    onChromeTouchStart(m);
    expect(stepScrollChrome(m, { scrollY: 100, maxScrollY: 1200, nowMs: 800, isTouchActive: true })).toBe(0);
  });

  it('resets to stage 0 when reaching top or calling resetScrollChrome', () => {
    const m = createScrollChromeMachine(400);
    m.stage = 2;
    expect(stepScrollChrome(m, { scrollY: 4, maxScrollY: 1200, nowMs: 900, isTouchActive: false })).toBe(0);

    m.stage = 2;
    expect(resetScrollChrome(m, 0)).toBe(0);
    expect(m.stage).toBe(0);
  });

  it('supports non-touch wheel scrolling with distance + cooldown gate', () => {
    const m = createScrollChromeMachine(0);
    expect(stepScrollChrome(m, { scrollY: 100, maxScrollY: 1200, nowMs: 100, isTouchActive: false })).toBe(1);
    // Too soon / too little travel -> stays at stage 1
    expect(stepScrollChrome(m, { scrollY: 150, maxScrollY: 1200, nowMs: 150, isTouchActive: false })).toBe(1);
    // Enough extra distance + cooldown -> advances to stage 2
    expect(stepScrollChrome(m, { scrollY: 320, maxScrollY: 1200, nowMs: 500, isTouchActive: false })).toBe(2);
  });
});
