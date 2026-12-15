/* Cribbage Duo: the offline shell.
 *
 * This file is a template. `offlineShell()` in vite.config.js fills in VERSION and FILES
 * after a web build and writes the result to dist/sw.js. It is not imported by the app
 * and it is not part of the dev server or of the iOS app build.
 *
 * What it is for: a phone that has opened the game once keeps its own copy of the page,
 * the script, the styles, the boards and the fonts. If the site or the network cannot be
 * reached, the game still opens from that copy instead of Safari's "can't open the page".
 * Playing still needs the database, so the game then shows its own "No connection" pill.
 *
 * Rules it follows, so a phone is never stuck on an old version:
 *   - The page itself is asked from the network first, past the browser's own cache (the
 *     host lets a page be reused for ten minutes). The stored copy is used only when the
 *     network fails, answers with an error, or takes longer than NAV_TIMEOUT_MS.
 *   - A version only installs if the page it stored is its own page (see `checkPage`).
 *   - An open page that turns out to be older than the shell reloads itself at the next
 *     quiet moment (src/app-update.js).
 *   - To remove the shell from phones, publish tools/app/sw-tombstone.js as sw.js.
 *   - Every build is a new VERSION with its own cache. A new version fetches all of its
 *     files fresh, takes over at once, and removes the caches of older versions of the
 *     same folder (never those of a copy in another folder of the site).
 *   - Only GET requests for this folder and for the two font hosts are touched. The
 *     database, sign-in and everything else go straight to the network.
 */

const VERSION = "edc89201034b";
const FILES = [
  "app-icon-180.png",
  "assets/index-B4_BN6MQ.css",
  "assets/index-Bfd_z-Tm.js",
  "assets/web-TGoJHnfN.js",
  "boards/driftwood.webp",
  "boards/obsidian.webp",
  "boards/walnut.webp",
  "cards/back.webp",
  "favicon.svg",
  "icons.svg",
  "./",
  "manifest.webmanifest",
  "table/felt.webp",
  "table/rail-driftwood.webp",
  "table/rail-obsidian.webp",
  "table/rail-walnut.webp"
];

const SCOPE = self.registration.scope;                 // https://ctrlcap.co/cribbage/
const SCOPE_PATH = new URL(SCOPE).pathname;            // /cribbage/
// Stored files are kept per SITE, not per folder, and a test copy can live in another
// folder of the same site. So the name carries the folder: each copy looks after its own
// versions and never removes the other's.
const SHELL_OF_THIS_FOLDER = `cribbage-shell:${SCOPE_PATH}:`;
const SHELL = SHELL_OF_THIS_FOLDER + VERSION;
const FONTS = 'cribbage-fonts-v1';
const FONT_CSS_HOST = 'fonts.googleapis.com';
const FONT_FILE_HOST = 'fonts.gstatic.com';
const NAV_TIMEOUT_MS = 3500;

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL);
    // 'reload' skips the browser's own HTTP cache, so a new version never stores a stale page.
    await cache.addAll(FILES.map((f) => new Request(new URL(f, SCOPE).href, { cache: 'reload' })));
    await checkPage(cache);
    await warmFonts(cache).catch(() => { /* fonts are a nicety: never fail the install for them */ });
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    for (const name of await caches.keys()) {
      if (name.startsWith(SHELL_OF_THIS_FOLDER) && name !== SHELL) await caches.delete(name);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (url.hostname === FONT_FILE_HOST) { event.respondWith(fontFile(req)); return; }
  if (url.hostname === FONT_CSS_HOST) { event.respondWith(fontCss(event)); return; }
  if (url.origin !== self.location.origin || !url.pathname.startsWith(SCOPE_PATH)) return;

  if (req.mode === 'navigate') {
    // Only the game's own page has a stored copy; any other document is the network's business.
    const rest = url.pathname.slice(SCOPE_PATH.length);
    if (rest === '' || rest === 'index.html') event.respondWith(page(req));
    return;
  }
  event.respondWith(file(req));
});

/**
 * Right after a deploy the host can still hand out the previous page for a short while.
 * Stored next to this version's files, that page would ask for a script that is neither
 * stored nor on the site any more: a blank screen on every offline start. So the page
 * must name only files of this version; if not, the install fails and is tried again the
 * next time the game is opened.
 */
async function checkPage(cache) {
  const res = await cache.match(SCOPE);
  const html = res ? await res.text() : '';
  const named = [...html.matchAll(/(?:src|href)="[^"]*?(assets\/[^"?#]+)"/g)].map((m) => m[1]);
  if (named.length && named.every((f) => FILES.includes(f))) return;
  await caches.delete(SHELL);
  throw new Error('offline shell: the stored page does not belong to version ' + VERSION);
}

/** The stored page for this version (whatever the query string: ?gift=xmas, ?sandbox=1 …). */
async function storedPage() {
  const cache = await caches.open(SHELL);
  return cache.match(SCOPE);
}

/** Network first, so an online phone always gets the newest version; stored copy otherwise. */
async function page(req) {
  // 'no-cache' asks the site every time (a cheap "not changed" answer when nothing is new)
  // instead of reusing the browser's own copy. A redirect is not followed: it comes back
  // as "not ok" and the stored page is used.
  const network = fetch(req.url, { cache: 'no-cache', redirect: 'manual', credentials: 'same-origin' });
  network.catch(() => { /* handled below; this only stops an unhandled-rejection warning */ });
  let timer;
  const slow = new Promise((resolve) => { timer = setTimeout(() => resolve(null), NAV_TIMEOUT_MS); });
  try {
    const res = await Promise.race([network, slow]);
    if (res && res.ok) return res;
    const stored = await storedPage();
    if (stored) return stored;
    return res || await network;          // nothing stored: keep waiting for the network
  } catch (err) {
    const stored = await storedPage();
    if (stored) return stored;
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

/** Scripts, styles, images: the stored copy if there is one (file names change with their content). */
async function file(req) {
  const hit = await caches.match(req);
  return hit || fetch(req);
}

/** Font files never change at their address: store on first use, then always from the store. */
async function fontFile(req) {
  const cache = await caches.open(FONTS);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
  return res;
}

/** The font stylesheet: answer from the store at once and refresh it in the background. */
async function fontCss(event) {
  const req = event.request;
  const cache = await caches.open(FONTS);
  const hit = await cache.match(req);
  const fresh = fetch(req).then((res) => {
    if (res.ok || res.type === 'opaque') cache.put(req, res.clone()).catch(() => {});
    return res;
  });
  if (!hit) return fresh;
  event.waitUntil(fresh.catch(() => {}));
  return hit;
}

/**
 * On a first visit the page asked for its fonts before this worker existed, so they are
 * not in the store yet. Read the stylesheet address out of the stored page, fetch it, and
 * fetch the Latin font files it names, so the second visit can already be offline.
 */
async function warmFonts(shell) {
  const pageRes = await shell.match(SCOPE);
  if (!pageRes) return;
  const html = await pageRes.clone().text();
  const m = html.match(/href="(https:\/\/fonts\.googleapis\.com\/[^"]+)"/);
  if (!m) return;
  const cssUrl = m[1].replace(/&amp;/g, '&');
  const cache = await caches.open(FONTS);
  if (await cache.match(cssUrl)) return;
  const res = await fetch(cssUrl);                    // readable: the host allows any origin
  if (!res.ok) return;
  const css = await res.clone().text();
  await cache.put(cssUrl, res);
  // Blocks are labelled /* latin */, /* latin-ext */, /* cyrillic */ …; only plain Latin is used.
  const urls = new Set();
  for (const block of css.split('/*')) {
    if (!/^\s*latin\s*\*\//.test(block)) continue;
    for (const u of block.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)) urls.add(u[1]);
  }
  await Promise.all([...urls].map(async (u) => {
    try {
      const f = await fetch(u);
      if (f.ok) await cache.put(u, f);
    } catch { /* one missing weight is not worth failing for */ }
  }));
}
