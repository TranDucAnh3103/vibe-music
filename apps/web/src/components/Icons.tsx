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

export const EyeIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7-10-7-10-7Z" />
      <circle cx="12" cy="12" r="3" />
    </>,
  );

export const EyeOffIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M10.7 5.1A10.9 10.9 0 0 1 12 5c6.5 0 10 7 10 7a18.2 18.2 0 0 1-3.1 4.1" />
      <path d="M6.6 6.6A18.3 18.3 0 0 0 2 12s3.5 7 10 7a10 10 0 0 0 5.4-1.6" />
      <path d="M14.1 14.1a3 3 0 0 1-4.2-4.2" />
      <path d="m2 2 20 20" />
    </>,
  );

export const LogOutIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4" />
      <path d="m16 17 5-5-5-5" />
      <path d="M21 12H9" />
    </>,
  );

export const UserIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 20a8 8 0 0 1 16 0" />
    </>,
  );

export const UsersIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
      <circle cx="9" cy="7" r="4" />
      <path d="M22 21v-2a4 4 0 0 0-3-3.87" />
      <path d="M16 3.13a4 4 0 0 1 0 7.75" />
    </>,
  );

export const HomeIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m3 10.5 9-7.5 9 7.5" />
      <path d="M5 9.5V20h5v-6h4v6h5V9.5" />
    </>,
  );

export const SearchIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>,
  );

export const LibraryIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m16 6 4 14" />
      <path d="M12 6v14" />
      <path d="M8 8v12" />
      <path d="M4 4v16" />
    </>,
  );

export const DiscIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="9" />
      <circle cx="12" cy="12" r="2.5" />
    </>,
  );

export const MusicNoteIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M9 18V5l12-2v13" />
      <circle cx="6" cy="18" r="3" />
      <circle cx="18" cy="16" r="3" />
    </>,
  );

export const HeartIcon = (props: IconProps) =>
  baseSvg(
    props,
    <path d="M19.5 12.6 12 20l-7.5-7.4A5 5 0 0 1 12 5.7a5 5 0 0 1 7.5 6.9Z" />,
  );

export const HeartFilledIcon = (props: IconProps) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="currentColor"
    class={props.class ?? 'h-4 w-4 shrink-0'}
  >
    <path d="M19.5 12.6 12 20l-7.5-7.4A5 5 0 0 1 12 5.7a5 5 0 0 1 7.5 6.9Z" />
  </svg>
);

export const ListMusicIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M21 15V6" />
      <path d="M18.5 18a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z" />
      <path d="M12 12H3" />
      <path d="M16 6H3" />
      <path d="M12 18H3" />
    </>,
  );

export const QueueIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M4 6h16" />
      <path d="M4 12h16" />
      <path d="M4 18h10" />
      <path d="m17 16 4 2-4 2v-4Z" />
    </>,
  );

export const SettingsIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="3" />
      <path d="M19.4 15a1.65 1.65 0 0 0 .33 1.82l.06.06a2 2 0 1 1-2.83 2.83l-.06-.06a1.65 1.65 0 0 0-1.82-.33 1.65 1.65 0 0 0-1 1.51V21a2 2 0 1 1-4 0v-.09A1.65 1.65 0 0 0 9 19.4a1.65 1.65 0 0 0-1.82.33l-.06.06a2 2 0 1 1-2.83-2.83l.06-.06a1.65 1.65 0 0 0 .33-1.82 1.65 1.65 0 0 0-1.51-1H3a2 2 0 1 1 0-4h.09A1.65 1.65 0 0 0 4.6 9a1.65 1.65 0 0 0-.33-1.82l-.06-.06a2 2 0 1 1 2.83-2.83l.06.06a1.65 1.65 0 0 0 1.82.33H9a1.65 1.65 0 0 0 1-1.51V3a2 2 0 1 1 4 0v.09a1.65 1.65 0 0 0 1 1.51 1.65 1.65 0 0 0 1.82-.33l.06-.06a2 2 0 1 1 2.83 2.83l-.06.06a1.65 1.65 0 0 0-.33 1.82V9c.26.604.852.997 1.51 1H21a2 2 0 1 1 0 4h-.09a1.65 1.65 0 0 0-1.51 1Z" />
    </>,
  );

export const PlayIcon = (props: IconProps) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="currentColor"
    class={props.class ?? 'h-4 w-4 shrink-0'}
  >
    <path d="M7 5.2v13.6a1 1 0 0 0 1.52.85l10.8-6.8a1 1 0 0 0 0-1.7L8.52 4.35A1 1 0 0 0 7 5.2Z" />
  </svg>
);

export const PauseIcon = (props: IconProps) => (
  <svg
    aria-hidden="true"
    viewBox="0 0 24 24"
    fill="currentColor"
    class={props.class ?? 'h-4 w-4 shrink-0'}
  >
    <rect x="6" y="4" width="4.5" height="16" rx="1.2" />
    <rect x="13.5" y="4" width="4.5" height="16" rx="1.2" />
  </svg>
);

export const SkipBackIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M19 20 9 12l10-8v16Z" />
      <path d="M5 19V5" />
    </>,
  );

export const SkipForwardIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m5 4 10 8-10 8V4Z" />
      <path d="M19 5v14" />
    </>,
  );

export const ShuffleIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M16 3h5v5" />
      <path d="M4 20 21 3" />
      <path d="M21 16v5h-5" />
      <path d="m15 15 6 6" />
      <path d="m4 4 5 5" />
    </>,
  );

export const RepeatIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11V9a3 3 0 0 1 3-3h15" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v2a3 3 0 0 1-3 3H3" />
    </>,
  );

export const RepeatOneIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m17 2 4 4-4 4" />
      <path d="M3 11V9a3 3 0 0 1 3-3h15" />
      <path d="m7 22-4-4 4-4" />
      <path d="M21 13v2a3 3 0 0 1-3 3H3" />
      <path d="M11 10h1v4" />
    </>,
  );

export const VolumeIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M11 5 6 9H2v6h4l5 4V5Z" />
      <path d="M15.54 8.46a5 5 0 0 1 0 7.07" />
      <path d="M19.07 4.93a10 10 0 0 1 0 14.14" />
    </>,
  );

export const VolumeMuteIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M11 5 6 9H2v6h4l5 4V5Z" />
      <path d="m22 9-6 6" />
      <path d="m16 9 6 6" />
    </>,
  );

export const PlusIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M12 5v14" />
      <path d="M5 12h14" />
    </>,
  );

export const TrashIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M3 6h18" />
      <path d="M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
    </>,
  );

export const EditIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.12 2.12 0 0 1 3 3L7 19l-4 1 1-4Z" />
    </>,
  );

export const ChevronUpIcon = (props: IconProps) =>
  baseSvg(props, <path d="m18 15-6-6-6 6" />);

export const ChevronDownIcon = (props: IconProps) =>
  baseSvg(props, <path d="m6 9 6 6 6-6" />);

export const XIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M18 6 6 18" />
      <path d="m6 6 12 12" />
    </>,
  );

export const ShieldIcon = (props: IconProps) =>
  baseSvg(
    props,
    <path d="M12 22s8-4 8-10V5l-8-3-8 3v7c0 6 8 10 8 10Z" />,
  );
