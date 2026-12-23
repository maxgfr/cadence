import type { VitePWAOptions } from 'vite-plugin-pwa'

/**
 * Service worker, precache and manifest. Only the app's own files are cached, never an API response: the precache,
 * plus the speech runtime when first used.
 */
export function pwaOptions(base: string): Partial<VitePWAOptions> {
  return {
    registerType: 'autoUpdate',
    injectRegister: 'auto',
    base,
    pwaAssets: { config: true, overrideManifestIcons: true },
    manifest: {
      id: '/',
      name: 'Cadence',
      short_name: 'Cadence',
      description: 'Plan and log gym, swim and sprint training. Local-first.',
      start_url: './',
      scope: './',
      display: 'standalone',
      theme_color: '#f4f4f2',
      background_color: '#f4f4f2',
      launch_handler: { client_mode: 'focus-existing' },
      shortcuts: [
        { name: 'Today', url: './#/' },
        { name: 'Log a session', url: './#/log' },
        { name: 'Progress', url: './#/progress' },
      ],
    },
    workbox: {
      globPatterns: ['**/*.{js,css,html,svg,png,webp,ico,woff2,json}'],
      // Not the app's: move.html brings over the data of the old address, the rest is for search engines.
      globIgnores: ['**/apple-splash-*.png', '**/move.html', 'about/**', 'og.png'],
      navigateFallbackDenylist: [/^\/(?:move\.html|about(?:\/|$)|robots\.txt|sitemap\.xml|og\.png)/],
      maximumFileSizeToCacheInBytes: 6 * 1024 * 1024,
      navigateFallback: 'index.html',
      cleanupOutdatedCaches: true,
    },
  }
}
