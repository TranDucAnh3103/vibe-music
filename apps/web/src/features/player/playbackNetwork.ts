export type StreamingPreference = 'auto' | 'saver' | 'original';
export type StreamQuality = 'saver' | 'original';

interface ConnectionInfo extends EventTarget {
  effectiveType?: string;
  saveData?: boolean;
  type?: string;
}

export function playbackConnection() {
  return (navigator as Navigator & { connection?: ConnectionInfo }).connection;
}

export function playbackNetwork(connection: Pick<ConnectionInfo, 'effectiveType' | 'saveData' | 'type'> | undefined,
  mobile: boolean, standalone: boolean,
) {
  const weak = ['slow-2g', '2g', '3g'].includes(connection?.effectiveType ?? '');
  const unknownMobileNetwork = mobile && standalone && (!connection?.type || connection.type === 'unknown');
  const metered = weak || Boolean(connection?.saveData) || connection?.type === 'cellular' || unknownMobileNetwork;
  return { weak, metered, compact: mobile || metered };
}

export function streamQuality(preference: StreamingPreference, metered: boolean): StreamQuality {
  if (preference === 'auto') return metered ? 'saver' : 'original';
  return preference;
}

export function shouldWarmNext(remaining: number, ahead: number, constrained: boolean) {
  if (remaining <= 0 || remaining > (constrained ? 60 : 15)) return false;
  return !constrained || ahead >= Math.min(10, remaining - 0.15);
}
