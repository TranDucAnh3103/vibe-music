import { createEffect } from 'solid-js';

export interface RangeSliderProps {
  id?: string | undefined;
  min: number;
  max: number;
  step?: number | undefined;
  value: number;
  ariaLabel: string;
  ariaValueText?: string | undefined;
  disabled?: boolean | undefined;
  onInput: (value: number) => void;
  onChange?: ((value: number) => void) | undefined;
  class?: string | undefined;
}

/**
 * Native <input type="range"> syncing CSS custom properties for cross-browser fill styling
 * (modern-web-guidance: slider).
 */
export function RangeSlider(props: RangeSliderProps) {
  let inputRef: HTMLInputElement | undefined;

  createEffect(() => {
    const el = inputRef;
    if (!el) return;
    el.style.setProperty('--attr-min', String(props.min));
    el.style.setProperty('--attr-max', String(Math.max(props.max, props.min)));
    el.style.setProperty('--control-value', String(props.value));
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
        e.currentTarget.style.setProperty('--control-value', String(next));
        props.onInput(next);
      }}
      onChange={(e) => {
        if (props.onChange) {
          props.onChange(Number(e.currentTarget.value));
        }
      }}
    />
  );
}
