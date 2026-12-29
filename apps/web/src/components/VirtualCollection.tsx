import { For, Show, createEffect, createMemo, createSignal, onCleanup, onMount, type Accessor, type JSX } from 'solid-js';
import { Dynamic } from 'solid-js/web';

const MAX_ITEMS = 30;

/** Keep the scroll height of the whole collection while mounting only nearby rows. */
export function VirtualCollection<T>(props: {
  items: readonly T[];
  as?: 'div' | 'ul' | 'ol';
  grid?: boolean;
  class?: string;
  children: (item: T, index: Accessor<number>) => JSX.Element;
}) {
  let collection!: HTMLElement;
  let frame = 0;
  const [range, setRange] = createSignal({ start: 0, end: MAX_ITEMS, before: 0, after: 0 });
  const startIndex = () => range().start < props.items.length ? range().start : 0;
  const visible = createMemo(() => {
    const start = startIndex();
    return props.items.slice(start, start === range().start ? range().end : MAX_ITEMS);
  });

  const measure = () => {
    const first = collection.querySelector(':scope > :not([data-virtual-spacer])');
    if (!first) {
      setRange({ start: 0, end: MAX_ITEMS, before: 0, after: 0 });
      return;
    }
    const style = getComputedStyle(collection);
    const columns = props.grid ? Math.max(1, style.gridTemplateColumns.trim().split(/\s+/).length) : 1;
    const gap = Number.parseFloat(style.rowGap) || 0;
    const pitch = first.getBoundingClientRect().height + gap;
    if (pitch <= 0) return;

    const main = collection.closest('main');
    const viewport = main && /auto|scroll/.test(getComputedStyle(main).overflowY)
      ? main.getBoundingClientRect()
      : { top: 0, bottom: window.innerHeight };
    const top = collection.getBoundingClientRect().top;
    const rows = Math.ceil(props.items.length / columns);
    const capacity = Math.max(1, Math.floor(MAX_ITEMS / columns));
    const firstVisible = Math.floor(Math.max(0, viewport.top - top) / pitch);
    const lastVisible = Math.ceil(Math.max(0, viewport.bottom - top) / pitch);
    const overscan = Math.max(0, Math.floor((capacity - Math.max(1, lastVisible - firstVisible)) / 2));
    const lastStart = Math.max(0, rows - capacity);
    const start = lastVisible >= rows
      ? lastStart
      : Math.min(lastStart, Math.max(0, firstVisible - overscan));
    const end = Math.min(rows, start + capacity);
    const next = {
      start: start * columns,
      end: end * columns,
      before: start ? start * pitch - gap : 0,
      after: end < rows ? (rows - end) * pitch - gap : 0,
    };
    setRange((prev) =>
      prev.start === next.start && prev.end === next.end &&
      Math.abs(prev.before - next.before) < 0.25 && Math.abs(prev.after - next.after) < 0.25
        ? prev : next,
    );
  };

  const schedule = () => {
    if (frame) return;
    frame = requestAnimationFrame(() => {
      frame = 0;
      measure();
    });
  };

  createEffect(() => {
    void props.items.length;
    schedule();
  });

  onMount(() => {
    const resize = typeof ResizeObserver === 'undefined' ? undefined : new ResizeObserver(schedule);
    resize?.observe(collection);
    const main = collection.closest('main');
    if (main) resize?.observe(main);
    const changes = new MutationObserver(schedule);
    changes.observe(collection, { childList: true });
    window.addEventListener('scroll', schedule, { capture: true, passive: true });
    window.addEventListener('resize', schedule);
    schedule();
    onCleanup(() => {
      resize?.disconnect();
      changes.disconnect();
      window.removeEventListener('scroll', schedule, true);
      window.removeEventListener('resize', schedule);
      cancelAnimationFrame(frame);
    });
  });

  const spacer = (height: number) => (
    <Dynamic
      component={props.as === 'ol' || props.as === 'ul' ? 'li' : 'div'}
      data-virtual-spacer=""
      aria-hidden="true"
      style={{ height: `${height}px`, 'grid-column': '1 / -1', 'flex-shrink': '0' }}
    />
  );

  return (
    <Dynamic
      component={props.as ?? 'div'}
      ref={(element: HTMLElement) => { collection = element; }}
      class={props.class}
      style={{
        'overflow-anchor': 'none',
        // At most six cards per row leaves enough of the item budget to fill tall desktop views.
        'grid-template-columns': props.grid
          ? 'repeat(auto-fill, minmax(max(160px, calc((100% - 5rem) / 6)), 1fr))'
          : undefined,
      }}
    >
      <Show when={range().before > 0}>{spacer(range().before)}</Show>
      <For each={visible()}>
        {(item, index) => props.children(item, () => startIndex() + index())}
      </For>
      <Show when={range().after > 0}>{spacer(range().after)}</Show>
    </Dynamic>
  );
}
