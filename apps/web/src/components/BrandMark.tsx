export interface BrandMarkProps {
  class?: string;
  withWordmark?: boolean;
}

export function BrandMark(props: BrandMarkProps) {
  return (
    <span class="inline-flex items-center gap-2.5">
      <img
        src="/brand/vibe-mark.svg"
        alt=""
        width="64"
        height="64"
        class={props.class ?? 'h-7 w-7 shrink-0'}
      />
      {props.withWordmark && (
        <span class="text-sm leading-none font-bold tracking-tight text-[var(--color-text)]">
          Vibe Music
        </span>
      )}
    </span>
  );
}
