// GitHub Pages demo, user portal: mock API first, then the real portal app.
import { keyFingerprint, officialKeyMask } from '@ds-balance/shared';
import { DEMO_KEYS } from './mock';
import { mountDemoBar } from './bar';

const PORTAL_STORAGE = 'ds-balance.portal.keys';
const SEEDED = 'ds-balance.demo.portal-seeded';
/** First visit: start with two sample keys already added, so the report shows right away. */
function seedKeys() {
  try {
    if (localStorage.getItem(SEEDED) || localStorage.getItem(PORTAL_STORAGE)) return;
    localStorage.setItem(SEEDED, '1');
    localStorage.setItem(
      PORTAL_STORAGE,
      JSON.stringify(
        DEMO_KEYS.slice(0, 2).map((key) => ({
          hash: keyFingerprint(key),
          masked: `${key.slice(0, 5)}••••${key.slice(-4)}`,
          official: officialKeyMask(key),
          hidden: false,
        })),
      ),
    );
  } catch {
    /* storage blocked: the welcome page shows the sample key instead */
  }
}
seedKeys();
mountDemoBar('portal', () => {
  try {
    localStorage.removeItem(SEEDED);
    localStorage.removeItem(PORTAL_STORAGE);
  } catch {
    /* ignore */
  }
  location.reload();
});
await import('../src/portal');
