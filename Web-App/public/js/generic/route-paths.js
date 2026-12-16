// The address of every view, in German and in English (generic/router.js reads them).

/** View (data-tab or view) → path in the address. */
/** @type {Record<string, string>} */
export const PATHS = {
  gallery: 'sammlung',
  // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
  parts: 'teile',
  minifigs: 'minifiguren',
  partslist: 'bauliste',
  finance: 'finanzen',
  // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
  wanted: 'merkliste',
  catalog: 'katalog',
  more: 'mehr',
  monitor: 'hintergrund',
  settings: 'verwaltung',
  profile: 'konto',
  vouchers: 'gutscheine',
  alerts: 'alarme',
  locations: 'lagerorte',
  // biome-ignore lint/plugin/german-names: page addresses users have bookmarked
  household: 'haushalt',
  shares: 'freigaben',
  data: 'daten',
  trash: 'papierkorb',
  comparison: 'vergleich',
  app: 'android-app',
};
/** The same views in the English interface; both sets of paths open everywhere, so a shared link
 * works whatever language the reader uses. */
/** @type {Record<string, string>} */
export const PATHS_EN = {
  gallery: 'collection',
  parts: 'parts',
  minifigs: 'minifigures',
  partslist: 'build-list',
  finance: 'finances',
  wanted: 'wishlist',
  catalog: 'catalogue',
  more: 'more',
  monitor: 'background',
  settings: 'admin',
  profile: 'account',
  vouchers: 'vouchers',
  alerts: 'alerts',
  locations: 'locations',
  household: 'household',
  shares: 'shares',
  data: 'data',
  trash: 'trash',
  comparison: 'compare',
  app: 'android-app',
};
