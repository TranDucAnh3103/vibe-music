import { describe, expect, it } from 'vitest';
import { render, screen } from '@solidjs/testing-library';
import {
  SkeletonCardRows,
  SkeletonDetailPage,
  SkeletonHomePage,
  SkeletonMediaGrid,
  SkeletonSearchResults,
  SkeletonShell,
  SkeletonStoragePanel,
  SkeletonTrackList,
} from '../components/Skeleton';

describe('responsive loading skeletons', () => {
  it('renders accessible busy status landmarks across all skeleton variants', () => {
    const cases: Array<{ label: string; node: () => ReturnType<typeof SkeletonShell> }> = [
      { label: 'Shell loading', node: () => <SkeletonShell label="Shell loading" /> },
      { label: 'Home loading', node: () => <SkeletonHomePage label="Home loading" /> },
      { label: 'Grid loading', node: () => <SkeletonMediaGrid label="Grid loading" count={6} /> },
      { label: 'List loading', node: () => <SkeletonMediaGrid label="List loading" list /> },
      { label: 'Detail loading', node: () => <SkeletonDetailPage label="Detail loading" kind="album" /> },
      { label: 'Artist loading', node: () => <SkeletonDetailPage label="Artist loading" kind="artist" /> },
      { label: 'Search loading', node: () => <SkeletonSearchResults label="Search loading" /> },
      { label: 'Tracks loading', node: () => <SkeletonTrackList label="Tracks loading" rows={4} /> },
      { label: 'Cards loading', node: () => <SkeletonCardRows label="Cards loading" rows={3} /> },
      { label: 'Storage loading', node: () => <SkeletonStoragePanel label="Storage loading" /> },
    ];

    for (const c of cases) {
      const { unmount } = render(c.node);
      const status = screen.getByRole('status', { name: c.label });
      expect(status).toHaveAttribute('aria-busy', 'true');
      unmount();
    }
  });
});
