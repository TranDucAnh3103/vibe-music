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

export const ChevronLeftIcon = (props: IconProps) =>
  baseSvg(props, <path d="m15 18-6-6 6-6" />);

export const ChevronRightIcon = (props: IconProps) =>
  baseSvg(props, <path d="m9 18 6-6-6-6" />);

export const PanelRightIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <rect x="3" y="3" width="18" height="18" rx="3" />
      <path d="M15 3v18" />
    </>,
  );

export const ClockIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>,
  );

export const GridIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <rect x="3" y="3" width="7" height="7" rx="1.5" />
      <rect x="14" y="3" width="7" height="7" rx="1.5" />
      <rect x="3" y="14" width="7" height="7" rx="1.5" />
      <rect x="14" y="14" width="7" height="7" rx="1.5" />
    </>,
  );

export const ListIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M8 6h13M8 12h13M8 18h13" />
      <path d="M3 6h.01M3 12h.01M3 18h.01" />
    </>,
  );

export const MaximizeIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m15 3 6 0 0 6" />
      <path d="m9 21-6 0 0-6" />
      <path d="M21 3l-7 7" />
      <path d="M3 21l7-7" />
    </>,
  );

export const MoreHorizontalIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="5" cy="12" r="1.4" fill="currentColor" />
      <circle cx="12" cy="12" r="1.4" fill="currentColor" />
      <circle cx="19" cy="12" r="1.4" fill="currentColor" />
    </>,
  );

export const TimerIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <line x1="10" x2="14" y1="2" y2="2" />
      <line x1="12" x2="15" y1="14" y2="11" />
      <circle cx="12" cy="14" r="8" />
    </>,
  );

export const SlidersIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <line x1="4" x2="4" y1="21" y2="14" />
      <line x1="4" x2="4" y1="10" y2="3" />
      <line x1="12" x2="12" y1="21" y2="12" />
      <line x1="12" x2="12" y1="8" y2="3" />
      <line x1="20" x2="20" y1="21" y2="16" />
      <line x1="20" x2="20" y1="12" y2="3" />
      <line x1="2" x2="6" y1="14" y2="14" />
      <line x1="10" x2="14" y1="8" y2="8" />
      <line x1="18" x2="22" y1="16" y2="16" />
    </>,
  );

export const KeyboardIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <rect width="20" height="14" x="2" y="5" rx="2" />
      <path d="M6 9h.01M10 9h.01M14 9h.01M18 9h.01M8 13h8" />
    </>,
  );

export const CopyIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <rect width="13" height="13" x="9" y="9" rx="2" />
      <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
    </>,
  );

export const GripVerticalIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="9" cy="6" r="1" fill="currentColor" />
      <circle cx="15" cy="6" r="1" fill="currentColor" />
      <circle cx="9" cy="12" r="1" fill="currentColor" />
      <circle cx="15" cy="12" r="1" fill="currentColor" />
      <circle cx="9" cy="18" r="1" fill="currentColor" />
      <circle cx="15" cy="18" r="1" fill="currentColor" />
    </>,
  );

export const HistoryIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M3 12a9 9 0 1 0 3-6.7L3 8" />
      <path d="M3 3v5h5" />
      <path d="M12 7v5l3 2" />
    </>,
  );

export const UndoIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M3 7v6h6" />
      <path d="M21 17a9 9 0 0 0-9-9 9 9 0 0 0-6 2.3L3 13" />
    </>,
  );

export const ArrowUpIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M12 19V5" />
      <path d="m5 12 7-7 7 7" />
    </>,
  );

export const UploadIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="17 8 12 3 7 8" />
      <line x1="12" y1="3" x2="12" y2="15" />
    </>,
  );

export const FolderIcon = (props: IconProps) =>
  baseSvg(
    props,
    <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.69-.9L9.6 3.9A2 2 0 0 0 7.93 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2Z" />,
  );

export const LinkIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71" />
      <path d="M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71" />
    </>,
  );

export const RadioIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M16.24 7.76a6 6 0 0 1 0 8.49m-8.48-.01a6 6 0 0 1 0-8.49m11.31-2.82a10 10 0 0 1 0 14.14m-14.14 0a10 10 0 0 1 0-14.14" />
    </>,
  );

export const AlertCircleIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <circle cx="12" cy="12" r="10" />
      <line x1="12" y1="8" x2="12" y2="12" />
      <line x1="12" y1="16" x2="12.01" y2="16" />
    </>,
  );

export const ArrowUpDownIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="m21 16-4 4-4-4" />
      <path d="M17 20V4" />
      <path d="m3 8 4-4 4 4" />
      <path d="M7 4v16" />
    </>,
  );

export const DownloadIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4" />
      <polyline points="7 10 12 15 17 10" />
      <line x1="12" y1="15" x2="12" y2="3" />
    </>,
  );

export const LockIcon = (props: IconProps) =>
  baseSvg(
    props,
    <>
      <rect x="3" y="11" width="18" height="11" rx="2" ry="2" />
      <path d="M7 11V7a5 5 0 0 1 10 0v4" />
    </>,
  );
