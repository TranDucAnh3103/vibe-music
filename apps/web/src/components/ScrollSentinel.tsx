import { onMount, onCleanup } from 'solid-js';

export function ScrollSentinel(props: { onReach: () => void }) {
  let marker!: HTMLDivElement;
  onMount(() => {
    if (typeof IntersectionObserver === 'undefined') return;
    const observer = new IntersectionObserver(([entry]) => {
      if (entry?.isIntersecting) props.onReach();
    });
    observer.observe(marker);
    onCleanup(() => observer.disconnect());
  });
  // Position the marker ahead of the end in both viewport and nested scrolling.
  return <div ref={marker} class="pointer-events-none h-px -translate-y-[320px]" aria-hidden="true" />;
}
