/**
 * Lightweight ambient tint sampler for the currently playing album cover.
 * Reads a 16x16 downscaled canvas and sets --color-now-wash subtly behind glass.
 * Always fails silently in restricted/jsdom environments.
 */
export function clearAmbientTint(): void {
  if (typeof document === 'undefined') return;
  document.documentElement.style.setProperty('--color-now-wash', 'transparent');
}

export function applyAmbientTintFromUrl(imageUrl: string | undefined): void {
  if (typeof document === 'undefined' || typeof Image === 'undefined') return;
  if (!imageUrl) {
    clearAmbientTint();
    return;
  }

  const img = new Image();
  img.crossOrigin = 'same-origin';
  img.onload = () => {
    try {
      const canvas = document.createElement('canvas');
      canvas.width = 16;
      canvas.height = 16;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;
      ctx.drawImage(img, 0, 0, 16, 16);
      const data = ctx.getImageData(0, 0, 16, 16).data;

      let r = 0;
      let g = 0;
      let b = 0;
      let weight = 0;
      for (let i = 0; i < data.length; i += 4) {
        const pr = data[i] ?? 0;
        const pg = data[i + 1] ?? 0;
        const pb = data[i + 2] ?? 0;
        const pa = data[i + 3] ?? 0;
        if (pa < 128) continue;
        // Favor saturated mid-bright tones over dark shadows/pure white.
        const max = Math.max(pr, pg, pb);
        const min = Math.min(pr, pg, pb);
        const sat = max === 0 ? 0 : (max - min) / max;
        const w = 0.25 + sat * 1.6;
        r += pr * w;
        g += pg * w;
        b += pb * w;
        weight += w;
      }
      if (weight <= 0) {
        clearAmbientTint();
        return;
      }
      const rr = Math.round(r / weight);
      const gg = Math.round(g / weight);
      const bb = Math.round(b / weight);
      document.documentElement.style.setProperty(
        '--color-now-wash',
        `rgb(${rr} ${gg} ${bb} / 0.22)`,
      );
    } catch {
      clearAmbientTint();
    }
  };
  img.onerror = () => clearAmbientTint();
  img.src = imageUrl;
}
