import { createEffect } from 'solid-js';

export interface RangeSliderProps {
  id?: string | undefined;
  min: number;
  max: number;
  step?: number | undefined;
  value: number;
  bufferedValue?: number | undefined;
  ariaLabel: string;
  ariaValueText?: string | undefined;
  disabled?: boolean | undefined;
  onInput: (value: number) => void;
  onChange?: ((value: number) => void) | undefined;
  onCommit?: ((value: number) => void) | undefined;
  class?: string | undefined;
}

/**
 * Native <input type="range"> syncing CSS custom properties for cross-browser fill & buffer styling
 * (modern-web-guidance: slider).
 */
export function RangeSlider(props: RangeSliderProps) {
  let inputRef: HTMLInputElement | undefined;

  createEffect(() => {
    const el = inputRef;
    if (!el) return;
    const min = props.min;
    const max = Math.max(props.max, min);
    const span = Math.max(0.0001, max - min);
    const valPct = Math.max(0, Math.min(100, ((props.value - min) / span) * 100));
    const bufPct =
      props.bufferedValue !== undefined
        ? Math.max(valPct, Math.min(100, ((props.bufferedValue - min) / span) * 100))
        : valPct;

    el.style.setProperty('--attr-min', String(min));
    el.style.setProperty('--attr-max', String(max));
    el.style.setProperty('--control-value', String(props.value));
    el.style.setProperty('--slider-progress', `${valPct}%`);
    el.style.setProperty('--slider-buffer-progress', `${bufPct}%`);
  });

  return (
    <input
      ref={inputRef}
      id={props.id}
      type="range"
      min={props.min}
      max={props.max}
      step={props.step ?? 1}
      value={props.value}
      disabled={props.disabled}
      aria-label={props.ariaLabel}
      aria-valuetext={props.ariaValueText}
      class={`range-slider ${props.class ?? ''}`}
      onInput={(e) => {
        const next = Number(e.currentTarget.value);
        const min = props.min;
        const max = Math.max(props.max, min);
        const pct = Math.max(0, Math.min(100, ((next - min) / Math.max(0.0001, max - min)) * 100));
        e.currentTarget.style.setProperty('--control-value', String(next));
        e.currentTarget.style.setProperty('--slider-progress', `${pct}%`);
        props.onInput(next);
      }}
      onChange={(e) => {
        const next = Number(e.currentTarget.value);
        props.onChange?.(next);
        props.onCommit?.(next);
      }}
    />
  );
}
