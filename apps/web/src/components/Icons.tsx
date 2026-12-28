import type { JSX } from 'solid-js';

interface IconProps {
  class?: string;
}

const baseSvg = (props: IconProps, children: JSX.Element) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="none"
    stroke="currentColor"
    stroke-width="1.75"
    stroke-linecap="round"
    stroke-linejoin="round"
    class={props.class ?? 'h-4 w-4 shrink-0'}
  >
    {children}
  </svg>
);

export const SunIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="4" />
      <path d="M12 2v2m0 16v2M4.93 4.93l1.41 1.41m11.32 11.32 1.41 1.41M2 12h2m16 0h2M4.93 19.07l1.41-1.41m11.32-11.32 1.41-1.41" />
    </>,
  );

export const MoonIcon = (props: IconProps) =>
  baseSvg(props, <path d="M21 12.79A9 9 0 1 1 11.21 3a7 7 0 0 0 9.79 9.79Z" />);

export const RefreshIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M21 12a9 9 0 0 1-15.5 6.36L3 16" />
      <path d="M3 21v-5h5" />
      <path d="M3 12a9 9 0 0 1 15.5-6.36L21 8" />
      <path d="M21 3v5h-5" />
    </>,
  );

export const CheckCircleIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="m8.5 12.5 2.5 2.5 4.5-5" />
    </>,
  );

export const AlertTriangleIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m10.3 3.9-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.7-3.1l-8-14a2 2 0 0 0-3.4 0Z" />
      <path d="M12 9v4m0 4h.01" />
    </>,
  );

export const WifiOffIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m2 2 20 20" />
      <path d="M8.5 16.5a5 5 0 0 1 7 0" />
      <path d="M5 12.85a10 10 0 0 1 5.17-2.69m6.13.99a10 10 0 0 1 2.7 1.7" />
      <path d="M12 20h.01" />
    </>,
  );

export const ActivityIcon = (props: IconProps) =>
  baseSvg(props, <path d="M22 12h-4l-3 7-6-14-3 7H2" />);
