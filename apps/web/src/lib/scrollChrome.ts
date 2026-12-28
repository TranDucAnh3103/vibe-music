/**
 * 2-stage progressive mobile scroll chrome state machine:
 * - stage 0: header visible, bottom nav visible
 * - stage 1: bottom nav hidden, header visible
 * - stage 2: both bottom nav & header hidden (scroll-to-top FAB visible)
 *
 * Designed so ONE swipe UP (scroll down) hides bottom nav first,
 * the NEXT swipe UP hides the top header;
 * ONE swipe DOWN (scroll up) reveals top header first,
 * the NEXT swipe DOWN reveals bottom nav.
 *
 * Also supports wheel / programmatic scrolling by enforcing a distance + cooldown gate
 * between consecutive stage transitions.
 */
export type ChromeStage = 0 | 1 | 2;

export interface ScrollChromeMachine {
  stage: ChromeStage;
  lastY: number;
  accumDelta: number;
  lastDirection: 0 | 1 | -1; // 1 = down (finger up), -1 = up (finger down)
  swipeLocked: boolean;
  lastTransitionAt: number;
}

export const CHROME_DOWN_THRESHOLD = 44;
export const CHROME_UP_THRESHOLD = 40;
export const CHROME_WHEEL_STEP_GATE = 140;
export const CHROME_TRANSITION_COOLDOWN_MS = 240;

export function createScrollChromeMachine(initialY = 0): ScrollChromeMachine {
  return {
    stage: 0,
    lastY: Math.max(0, initialY),
    accumDelta: 0,
    lastDirection: 0,
    swipeLocked: false,
    lastTransitionAt: 0,
  };
}

export function onChromeTouchStart(m: ScrollChromeMachine): void {
  m.swipeLocked = false;
  m.accumDelta = 0;
  m.lastDirection = 0;
}

export function resetScrollChrome(m: ScrollChromeMachine, currentY = 0): ChromeStage {
  m.stage = 0;
  m.lastY = Math.max(0, currentY);
  m.accumDelta = 0;
  m.lastDirection = 0;
  m.swipeLocked = false;
  return 0;
}

export interface ScrollSample {
  scrollY: number;
  maxScrollY: number;
  nowMs: number;
  isTouchActive?: boolean;
}

/**
 * Pure step function (easily unit-tested without browser DOM quirks).
 * Returns the updated ChromeStage.
 */
export function stepScrollChrome(m: ScrollChromeMachine, sample: ScrollSample): ChromeStage {
  // Clamp against iOS/Android rubber-band overscroll per modern-web-guidance.
  const y = Math.max(0, Math.min(sample.scrollY, Math.max(0, sample.maxScrollY)));

  if (y <= 12) {
    return resetScrollChrome(m, y);
  }

  const delta = y - m.lastY;
  m.lastY = y;
  if (Math.abs(delta) < 1) {
    return m.stage;
  }

  const dir: 1 | -1 = delta > 0 ? 1 : -1;
  if (dir !== m.lastDirection) {
    // Reversing direction immediately starts a fresh swipe gesture.
    m.lastDirection = dir;
    m.accumDelta = Math.abs(delta);
    m.swipeLocked = false;
  } else {
    m.accumDelta += Math.abs(delta);
  }

  if (m.swipeLocked) {
    // For active touch drags, wait for the next touchstart (separate swipe gesture).
    if (sample.isTouchActive) {
      return m.stage;
    }
    // For non-touch wheel / programmatic scrolling, allow another step after extra travel + cooldown.
    if (
      m.accumDelta < CHROME_WHEEL_STEP_GATE ||
      sample.nowMs - m.lastTransitionAt < CHROME_TRANSITION_COOLDOWN_MS
    ) {
      return m.stage;
    }
    m.swipeLocked = false;
    m.accumDelta = Math.abs(delta);
  }

  if (dir === 1 && y > 36 && m.accumDelta >= CHROME_DOWN_THRESHOLD) {
    if (m.stage < 2) {
      m.stage = (m.stage + 1) as ChromeStage;
      m.lastTransitionAt = sample.nowMs;
      m.accumDelta = 0;
      m.swipeLocked = true;
    }
  } else if (dir === -1 && m.accumDelta >= CHROME_UP_THRESHOLD) {
    if (m.stage > 0) {
      m.stage = (m.stage - 1) as ChromeStage;
      m.lastTransitionAt = sample.nowMs;
      m.accumDelta = 0;
      m.swipeLocked = true;
    }
  }

  return m.stage;
}
