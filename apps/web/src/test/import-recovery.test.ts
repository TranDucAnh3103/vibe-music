import { afterEach, expect, it } from 'vitest';
import { loadFileFailures, saveFileFailures } from '../features/import/importRecovery';

afterEach(() => localStorage.clear());

it('recovers failure metadata for the same account and clears it after successful retry', () => {
  const failure = {
    path: 'album/sample.mp3', title: 'Sample', artist: '', album: '',
    track_number: '', error: 'audio conversion failed',
  };
  saveFileFailures('account-a', [failure]);
  expect(loadFileFailures('account-a')).toEqual([failure]);
  expect(loadFileFailures('account-b')).toEqual([]);
  saveFileFailures('account-a', []);
  expect(loadFileFailures('account-a')).toEqual([]);
});
