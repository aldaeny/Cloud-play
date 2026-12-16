/**
 * Real-Chromium layout regression for the Live TV page and the shared bottom dock.
 *
 *   BASE_URL=http://127.0.0.1:3000 npm run test:layout --workspace aether-web
 *
 * Covers 375 / 390 / 430 px phones, tablet and desktop, RTL + LTR and dark + light.
 * Every assertion measures the live DOM (no snapshots): dock reservation, dock
 * fixedness while scrolling, clearance of ALL interactive content at maximum
 * scroll, category-rail scrolling/clipping, filter grid, empty-state card and
 * page-wide horizontal overflow. Chromium comes from the environment
 * (PLAYWRIGHT_CHROMIUM_EXECUTABLE or @sparticuz/chromium); nothing is bundled.
 */
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { chromium } from 'playwright-core';

const base = process.env.BASE_URL || 'http://127.0.0.1:3000';
let executable = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE || '';
let args = [];
let env = { ...process.env };
if (!executable) {
  try {
    const sparticuz = (await import('@sparticuz/chromium')).default;
    executable = await sparticuz.executablePath();
    // `--single-process` crashes Chromium when a second context is opened.
    args = [...sparticuz.args, '--disable-gpu', '--disable-dev-shm-usage'].filter(arg => arg !== '--single-process');
    if (existsSync('/tmp/al2023/lib')) env = { ...env, LD_LIBRARY_PATH: '/tmp/al2023/lib', FONTCONFIG_PATH: '/tmp/fonts' };
  } catch { executable = chromium.executablePath(); }
}

const browser = await chromium.launch({ executablePath: executable, headless: true, args, env });
let passed = 0; let failed = 0;
async function check(name, fn) {
  try { await fn(); passed++; console.log(`  PASS  ${name}`); }
  catch (error) { failed++; console.log(`  FAIL  ${name}\n        ${error.message}`); }
}

/** `html { scroll-behavior: smooth }` means focus/anchor scrolling animates. */
async function settleScroll(page) {
  await page.evaluate(() => { window.__cpLastY = window.scrollY; window.__cpStable = 0; });
  await page.waitForFunction(() => {
    const y = window.scrollY;
    if (window.__cpLastY === y) window.__cpStable += 1;
    else { window.__cpStable = 0; window.__cpLastY = y; }
    return window.__cpStable >= 3;
  }, undefined, { polling: 120, timeout: 8000 });
}

/** Geometry of the dock's real visual top (the pill and the detached search). */
const DOCK_TOP = `(() => {
  const bar = document.querySelector('.cp-nav-bar');
  if (!bar) return Infinity;
  const tops = [bar.getBoundingClientRect().top];
  const search = document.querySelector('.cp-nav-search');
  if (search && search.getBoundingClientRect().height > 0) tops.push(search.getBoundingClientRect().top);
  return Math.min(...tops);
})()`;

const viewports = [
  { name: 'phone-375', width: 375, height: 812 },
  { name: 'phone-390', width: 390, height: 844 },
  { name: 'phone-430', width: 430, height: 932 },
  { name: 'tablet-820', width: 820, height: 1180 },
  { name: 'desktop-1440', width: 1440, height: 900 },
];
const modes = [
  { language: 'ar', theme: 'dark' },
  { language: 'en', theme: 'light' },
  { language: 'ar', theme: 'light' },
  { language: 'en', theme: 'dark' },
];

console.log('\nCloud Play Live layout regression (real Chromium)\n');
const pageErrors = [];

for (const viewport of viewports) {
  for (const mode of modes) {
    // The full 4-way theme/direction matrix on one phone; the two diagonal
    // combinations everywhere else keeps the run fast without losing coverage.
    if (viewport.name !== 'phone-390' && mode.language !== (mode.theme === 'dark' ? 'ar' : 'en')) continue;
    const label = `${viewport.name} ${mode.language}/${mode.theme}`;
    const context = await browser.newContext({
      viewport: { width: viewport.width, height: viewport.height },
      isMobile: viewport.width < 500, hasTouch: viewport.width < 500,
      locale: mode.language === 'ar' ? 'ar-IQ' : 'en-US',
    });
    const page = await context.newPage();
    page.on('pageerror', error => pageErrors.push(`${label}: ${error.message}`));
    await page.addInitScript(([language, theme]) => {
      localStorage.setItem('cloudplay-language', language);
      localStorage.setItem('cloudplay-theme', theme);
      localStorage.setItem('cloudplay-reduce-motion', 'true');
      // The app forces dark once per device (appearance.ts); mark it as already done.
      localStorage.setItem('cloudplay-dark-return-v1', 'done');
    }, [mode.language, mode.theme]);
    const response = await page.goto(`${base}/live`, { waitUntil: 'networkidle' });
    assert.equal(response?.status(), 200, `${label} /live status`);
    // Desktop (>= 960px) hides the floating dock by design (fixes.css) and the
    // shared header carries the six destinations instead. The dock stays in the
    // DOM, so wait for it to be attached and assert its state per width.
    const dockShown = viewport.width < 960;
    await page.waitForSelector('.cp-nav-bar', { state: dockShown ? 'visible' : 'attached' });
    await page.waitForTimeout(250);

    await check(`${label}: direction, theme and no horizontal overflow`, async () => {
      const state = await page.evaluate(() => ({
        dir: document.documentElement.dir,
        lang: document.documentElement.lang,
        light: !!document.querySelector('.site.theme-light'),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      }));
      assert.equal(state.dir, mode.language === 'ar' ? 'rtl' : 'ltr');
      assert.equal(state.lang, mode.language);
      assert.equal(state.light, mode.theme === 'light');
      assert.ok(state.overflow <= 1, `page overflow ${state.overflow}px`);
    });

    // Only the active capsule shows a label; the icon-only items keep theirs at
    // zero width on purpose, so clipping is judged on the visible one.
    await check(`${label}: the active capsule label is not clipped`, async () => {
      const clipped = await page.evaluate(() => [...document.querySelectorAll('.cp-nav-btn.cp-nav-active .cp-nav-label')]
        .filter(node => node.getBoundingClientRect().width > 8 && node.scrollHeight > node.clientHeight + 1)
        .map(node => `${node.textContent}: ${node.clientHeight}<${node.scrollHeight}`));
      assert.deepEqual(clipped, [], `clipped labels: ${clipped.join(', ')}`);
    });

    await check(`${label}: dock stays fixed while the page scrolls`, async () => {
      if (!dockShown) {
        // Desktop design: the dock is hidden and the header nav is the navigation.
        const state = await page.evaluate(() => ({
          dock: getComputedStyle(document.querySelector('.cp-global-nav')).display,
          nav: getComputedStyle(document.querySelector('.app-header-nav')).display,
          links: [...document.querySelectorAll('.app-header-nav a')].map(a => a.getAttribute('href')),
        }));
        assert.equal(state.dock, 'none', 'the dock must stay hidden at this width');
        assert.equal(state.nav, 'flex', 'the header nav must take over at this width');
        assert.deepEqual(state.links, ['/', '/movies', '/series', '/live', '/favorites', '/settings']);
        return;
      }
      const before = await page.evaluate(() => document.querySelector('.cp-nav-bar').getBoundingClientRect().top);
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await page.waitForTimeout(200);
      const after = await page.evaluate(() => ({
        top: document.querySelector('.cp-nav-bar').getBoundingClientRect().top,
        position: getComputedStyle(document.querySelector('.cp-global-nav')).position,
        scrolled: window.scrollY,
      }));
      assert.equal(after.position, 'fixed');
      assert.equal(after.top, before, 'dock moved while scrolling');
      assert.ok(after.scrolled > 0 || viewport.height > 1000, 'page did not scroll');
    });

    await check(`${label}: bottom reserve covers the dock incl. the search button`, async () => {
      if (!dockShown) {
        // No dock on desktop: the space it used to reserve must be returned.
        const reserve = await page.evaluate(() => ({
          padding: parseFloat(getComputedStyle(document.body).paddingBottom),
          mainPadding: parseFloat(getComputedStyle(document.querySelector('main.live-page')).paddingBottom),
        }));
        assert.equal(reserve.padding, 0, `desktop must not reserve dock space: ${reserve.padding}px`);
        assert.equal(reserve.mainPadding, 0, `main still reserves dock space: ${reserve.mainPadding}px`);
        return;
      }
      const reserve = await page.evaluate(dockTop => ({
        padding: parseFloat(getComputedStyle(document.body).paddingBottom),
        dockHeight: window.innerHeight - dockTop,
        scrollPadding: parseFloat(getComputedStyle(document.documentElement).scrollPaddingBottom) || 0,
      }), await page.evaluate(DOCK_TOP));
      assert.ok(reserve.padding >= reserve.dockHeight,
        `reserve ${reserve.padding}px < dock ${reserve.dockHeight}px`);
      assert.ok(reserve.scrollPadding >= reserve.dockHeight,
        `scroll-padding ${reserve.scrollPadding}px < dock ${reserve.dockHeight}px`);
    });

    await check(`${label}: no interactive element is covered at maximum scroll`, async () => {
      await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
      await settleScroll(page);
      if (!dockShown) {
        // Desktop: nothing overlays the bottom of the page and every interactive
        // element ends inside the viewport at maximum scroll.
        const below = await page.evaluate(() => [...document.querySelectorAll('main.live-page a, main.live-page button, main.live-page select, main.live-page input')]
          .map(node => ({ text: (node.textContent || node.getAttribute('aria-label') || node.tagName).trim().slice(0, 28), bottom: node.getBoundingClientRect().bottom }))
          .filter(item => item.bottom > window.innerHeight + 1)
          .map(item => `${item.text} (${item.bottom.toFixed(1)}px)`));
        assert.deepEqual(below, [], `below the viewport at maximum scroll: ${below.join(', ')}`);
        return;
      }
      const covered = await page.evaluate(dockTop => [...document.querySelectorAll('main.live-page a, main.live-page button, main.live-page select, main.live-page input')]
        .map(node => ({ text: (node.textContent || node.getAttribute('aria-label') || node.tagName).trim().slice(0, 28), bottom: node.getBoundingClientRect().bottom }))
        .filter(item => item.bottom > dockTop + 1)
        .map(item => `${item.text} (${item.bottom.toFixed(1)}px)`), await page.evaluate(DOCK_TOP));
      assert.deepEqual(covered, [], `covered by the dock: ${covered.join(', ')}`);
    });

    await check(`${label}: keyboard focus scrolls clear of the dock`, async () => {
      await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
      await settleScroll(page);
      await page.locator('main.live-page > a.live-button').focus();
      await settleScroll(page);
      if (!dockShown) {
        const inside = await page.evaluate(() => {
          const box = document.querySelector('main.live-page > a.live-button').getBoundingClientRect();
          return box.top >= 0 && box.bottom <= window.innerHeight;
        });
        assert.equal(inside, true, 'focused link is outside the viewport');
        return;
      }
      const gap = await page.evaluate(dockTop => dockTop - document.querySelector('main.live-page > a.live-button').getBoundingClientRect().bottom,
        await page.evaluate(DOCK_TOP));
      assert.ok(gap >= 0, `focused link sits ${Math.abs(gap).toFixed(1)}px under the dock`);
    });

    // No operator playlist is configured in tests, so /live renders the open
    // source tiers (app/live/page.tsx): the licensed filters and category rail
    // only exist once a catalog is connected (covered by the catalog block).
    await check(`${label}: the source switch keeps its three tiers inside the column`, async () => {
      const state = await page.evaluate(() => {
        const main = document.querySelector('main.live-page');
        const group = document.querySelector('.live-mode');
        if (!main || !group) return null;
        const shell = main.getBoundingClientRect();
        return {
          shell: { left: shell.left, right: shell.right },
          tabs: [...group.querySelectorAll('.live-mode-tab')].map(node => {
            const box = node.getBoundingClientRect();
            const title = node.querySelector('strong');
            return { x: box.x, right: box.right, h: box.height, title: title.textContent.trim(), clipped: title.scrollWidth > title.clientWidth + 1 };
          }),
        };
      });
      assert.ok(state, 'the live page has no source switch (open sources missing)');
      assert.equal(state.tabs.length, 3, 'the source switch lost a tier');
      assert.deepEqual(state.tabs.map(tab => tab.title), mode.language === 'ar'
        ? ['قنوات منتقاة', 'الدليل العالمي', 'سيرفر Xtream']
        : ['Curated channels', 'World directory', 'Xtream Server']);
      for (const tab of state.tabs) {
        assert.ok(tab.x >= state.shell.left - 1 && tab.right <= state.shell.right + 1, 'a source tier escapes the content column');
        assert.ok(tab.h >= 44, `a source tier is shorter than 44px: ${tab.h}`);
        assert.equal(tab.clipped, false, `a source tier clips its title: ${tab.title}`);
      }
    });

    await check(`${label}: the open-source panel keeps its message and fits the column`, async () => {
      const panel = await page.evaluate(() => {
        const main = document.querySelector('main.live-page');
        const node = document.querySelector('.live-open-sources');
        if (!main || !node) return null;
        const shell = main.getBoundingClientRect();
        const box = node.getBoundingClientRect();
        const title = node.querySelector('h2');
        const copy = node.querySelector('p');
        return {
          shell: { left: shell.left, right: shell.right },
          x: box.x, right: box.right,
          title: title.textContent.trim(),
          titleFits: title.scrollWidth <= title.clientWidth + 1,
          copyFits: copy.scrollWidth <= copy.clientWidth + 1,
          copy: copy.textContent.trim(),
        };
      });
      assert.ok(panel, 'open-source state missing (operator source must stay unconfigured in tests)');
      assert.equal(panel.title, mode.language === 'ar' ? 'قنوات مباشرة مفتوحة للجميع' : 'Open live TV for everyone');
      assert.ok(panel.copy.length > 0, 'the open-source panel lost its message');
      assert.ok(panel.x >= panel.shell.left - 1 && panel.right <= panel.shell.right + 1, 'the open-source panel escapes the content column');
      assert.equal(panel.titleFits, true, 'the open-source title overflows');
      assert.equal(panel.copyFits, true, 'the open-source copy overflows');
    });

    await check(`${label}: public channels and the satellite reference fit the column`, async () => {
      const state = await page.evaluate(() => {
        const main = document.querySelector('main.live-page');
        if (!main) return null;
        const shell = main.getBoundingClientRect();
        const boxes = selector => [...document.querySelectorAll(selector)].map(node => {
          const box = node.getBoundingClientRect();
          return { x: box.x, right: box.right, clipped: node.scrollWidth > node.clientWidth + 1 };
        });
        return {
          shell: { left: shell.left, right: shell.right },
          cards: boxes('.ptv-card'),
          fta: boxes('.fta-card'),
          overflow: document.documentElement.scrollWidth - window.innerWidth,
        };
      });
      assert.ok(state, 'the live page is missing');
      assert.ok(state.cards.length > 0, 'public channels did not render');
      assert.ok(state.fta.length > 0, 'the satellite reference did not render');
      for (const item of [...state.cards, ...state.fta]) {
        assert.ok(item.x >= state.shell.left - 1 && item.right <= state.shell.right + 1, 'a public source card escapes the content column');
      }
      assert.ok(state.cards.every(card => !card.clipped), 'a public channel card clips its content');
      assert.ok(state.overflow <= 1, `public sources widen the page: ${state.overflow}px`);
    });

    await context.close();
  }
}

// Desktop widths: the floating dock is hidden from 960px up by design
// (fixes.css) and the shared header carries the six destinations. Verify the
// real header links: visible, clickable, navigating and keyboard reachable.
for (const width of [960, 1280, 1440, 1920]) {
  const label = `desktop-${width}`;
  const context = await browser.newContext({ viewport: { width, height: 900 } });
  const page = await context.newPage();
  page.on('pageerror', error => pageErrors.push(`${label}: ${error.message}`));
  await page.addInitScript(() => {
    localStorage.setItem('cloudplay-language', 'ar');
    localStorage.setItem('cloudplay-theme', 'dark');
    localStorage.setItem('cloudplay-reduce-motion', 'true');
    localStorage.setItem('cloudplay-dark-return-v1', 'done');
  });
  const response = await page.goto(`${base}/live`, { waitUntil: 'networkidle' });
  assert.equal(response?.status(), 200, `${label} /live status`);
  await page.waitForTimeout(250);

  await check(`${label}: dock hidden, header nav visible with six links, no overlay or overflow`, async () => {
    const state = await page.evaluate(() => {
      const dock = document.querySelector('.cp-global-nav');
      const nav = document.querySelector('.app-header-nav');
      const box = nav.getBoundingClientRect();
      return {
        dock: dock ? getComputedStyle(dock).display : 'missing',
        nav: nav ? getComputedStyle(nav).display : 'missing',
        links: [...nav.querySelectorAll('a')].map(a => ({
          href: a.getAttribute('href'),
          w: Math.round(a.getBoundingClientRect().width),
          h: Math.round(a.getBoundingClientRect().height),
        })),
        navLeft: box.left, navRight: box.right,
        reserve: parseFloat(getComputedStyle(document.body).paddingBottom),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
        dir: document.documentElement.dir,
      };
    });
    assert.equal(state.dock, 'none', 'the desktop dock must stay hidden');
    assert.equal(state.nav, 'flex', 'the header nav must be visible');
    assert.deepEqual(state.links.map(l => l.href), ['/', '/movies', '/series', '/live', '/favorites', '/settings']);
    assert.ok(state.links.every(l => l.w > 8 && l.h > 8), `a header link is not visible: ${JSON.stringify(state.links)}`);
    assert.ok(state.navLeft >= 0 && state.navRight <= width + 1, 'header nav escapes the viewport');
    assert.equal(state.reserve, 0, `desktop must not reserve dock space: ${state.reserve}px`);
    assert.ok(state.overflow <= 1, `overflow ${state.overflow}px`);
    assert.equal(state.dir, 'rtl');
  });

  await check(`${label}: header links are keyboard reachable and navigate for real`, async () => {
    for (const href of ['/movies', '/series', '/favorites', '/settings', '/']) {
      const link = page.locator(`.app-header-nav a[href="${href}"]`);
      await link.focus();
      assert.equal(await page.evaluate(() => document.activeElement?.getAttribute('href')), href, `${href} cannot take focus`);
      await link.click();
      await page.waitForURL(url => url.pathname === href, { timeout: 15000 });
      await page.waitForTimeout(250);
      const state = await page.evaluate(() => ({
        heading: (document.querySelector('h1')?.textContent || '').trim(),
        overflow: document.documentElement.scrollWidth - window.innerWidth,
      }));
      assert.ok(state.heading.length > 0, `${href} rendered no heading`);
      assert.ok(state.overflow <= 1, `${href} overflow ${state.overflow}px`);
    }
    await page.goto(`${base}/live`, { waitUntil: 'networkidle' });
    await page.waitForTimeout(200);
  });

  await context.close();
}

// Populated catalog: test-only interception (production still calls the real
// licensed endpoint). Verifies the Live page no longer inherits the Home page's
// `.live-section` / `.live-panel` rules from globals.css.
for (const width of [375, 1440]) {
  const ctx = await browser.newContext({ viewport: { width, height: width < 500 ? 812 : 900 }, isMobile: width < 500, hasTouch: width < 500 });
  const catalog = await ctx.newPage();
  catalog.on('pageerror', error => pageErrors.push(`catalog-${width}: ${error.message}`));
  await catalog.addInitScript(() => {
    localStorage.setItem('cloudplay-language', 'ar');
    localStorage.setItem('cloudplay-theme', 'dark');
    localStorage.setItem('cloudplay-dark-return-v1', 'done');
  });
  await catalog.route('**/api/iptv/licensed', route => route.fulfill({ json: { data: [
    { id: 'layout-1', name: 'قناة اختبار التخطيط الأولى', group: 'Sports', epgId: '', playable: false },
    { id: 'layout-2', name: 'قناة اختبار التخطيط الثانية بعنوان طويل جداً', group: 'News', epgId: '', playable: false },
  ] } }));
  await catalog.route('**/api/iptv/epg', route => route.fulfill({ status: 503, json: { error: 'GUIDE_UNAVAILABLE' } }));

  await check(`catalog ${width}px: category sections keep Live spacing (no Home-style 85px band)`, async () => {
    await catalog.goto(`${base}/live`, { waitUntil: 'networkidle' });
    await catalog.waitForSelector('.live-card');
    const state = await catalog.evaluate(() => ({
      sections: [...document.querySelectorAll('.live-channel-section')].map(node => parseFloat(getComputedStyle(node).paddingBottom)),
      legacy: document.querySelectorAll('main.live-page .live-section').length,
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      cards: [...document.querySelectorAll('.live-card')].map(node => node.scrollWidth - node.clientWidth),
    }));
    assert.ok(state.sections.length >= 1, 'no category sections rendered');
    assert.ok(state.sections.every(value => value === 0), `inherited Home padding: ${state.sections.join(',')}`);
    assert.equal(state.legacy, 0, 'Live still uses the Home class name');
    assert.ok(state.overflow <= 1, `catalog overflow ${state.overflow}px`);
    assert.ok(state.cards.every(value => value <= 1), 'a channel card clips its content');
  });

  // The licensed filters, the category rail and the filtered empty state only
  // exist once an operator playlist is connected; this fixture is that state.
  await check(`catalog ${width}px: filters, category rail and the empty search state fit the column`, async () => {
    await catalog.goto(`${base}/live`, { waitUntil: 'networkidle' });
    await catalog.waitForSelector('.live-filters');
    await catalog.waitForSelector('.live-card');
    const layout = await catalog.evaluate(async () => {
      const shell = document.querySelector('main.live-page').getBoundingClientRect();
      const strip = document.querySelector('.live-categories');
      const chips = [...strip.children];
      const rtl = getComputedStyle(strip).direction === 'rtl';
      const box = () => strip.getBoundingClientRect();
      const overflowBefore = document.documentElement.scrollWidth - window.innerWidth;
      strip.scrollLeft = 0;
      await new Promise(resolve => setTimeout(resolve, 120));
      const first = chips[0].getBoundingClientRect();
      const startInset = rtl ? box().right - first.right : first.left - box().left;
      strip.scrollLeft = rtl ? -strip.scrollWidth : strip.scrollWidth;
      await new Promise(resolve => setTimeout(resolve, 120));
      const last = chips[chips.length - 1].getBoundingClientRect();
      const endInset = rtl ? last.left - box().left : box().right - last.right;
      const moved = strip.scrollLeft !== 0;
      strip.scrollLeft = 0;
      const fields = [...document.querySelectorAll('.live-filter-row label')].map(node => {
        const label = node.getBoundingClientRect();
        const select = node.querySelector('select').getBoundingClientRect();
        return { x: label.x, right: label.right, y: label.y, w: label.width, control: select.height };
      });
      return {
        shell: { left: shell.left, right: shell.right },
        rail: { x: box().x, right: box().right },
        scrollable: strip.scrollWidth > strip.clientWidth,
        moved, rtl, startInset, endInset,
        shrink: getComputedStyle(chips[0]).flexShrink,
        chipClipped: chips.some(chip => chip.scrollWidth > chip.clientWidth + 1),
        chipHeight: Math.min(...chips.map(chip => chip.getBoundingClientRect().height)),
        active: chips.filter(chip => chip.getAttribute('aria-pressed') === 'true').length,
        overflowDelta: (document.documentElement.scrollWidth - window.innerWidth) - overflowBefore,
        fields,
      };
    });
    assert.equal(layout.rtl, true);
    assert.ok(layout.scrollable || width >= 960, 'category rail does not scroll on a phone');
    if (layout.scrollable) assert.ok(layout.moved, 'category rail did not scroll');
    assert.equal(layout.shrink, '0', 'chips are allowed to shrink');
    assert.equal(layout.chipClipped, false, 'a chip clips its own label');
    // screens.css is imported after live.css and owns the chip: min-height 36px.
    assert.ok(layout.chipHeight >= 36, `chip shorter than its 36px minimum: ${layout.chipHeight}`);
    assert.equal(layout.active, 1, 'active category highlight lost');
    assert.ok(layout.startInset >= 0, `first chip clipped by ${Math.abs(layout.startInset).toFixed(1)}px`);
    assert.ok(layout.endInset >= 0, `last chip clipped by ${Math.abs(layout.endInset).toFixed(1)}px`);
    assert.ok(layout.overflowDelta <= 1, `rail scrolling widened the page by ${layout.overflowDelta}px`);
    assert.ok(layout.rail.x >= layout.shell.left - 1 && layout.rail.right <= layout.shell.right + 1, 'category rail escapes the content column');
    // Sort moved to the results toolbar (SortDropdown); the row keeps Country + Quality.
    assert.equal(layout.fields.length, 2, 'country/quality filters missing');
    assert.equal(await catalog.locator('.live-toolbar [aria-haspopup="listbox"]').count(), 1, 'sort dropdown missing from the toolbar');
    assert.equal(await catalog.locator('.live-toolbar [role="group"] button').count(), 2, 'view-mode toggle missing');
    for (const field of layout.fields) {
      assert.ok(field.control >= 44, `select shorter than 44px: ${field.control}`);
      assert.ok(field.x >= layout.shell.left - 1 && field.right <= layout.shell.right + 1, 'filter escapes the content column');
    }
    assert.equal(layout.fields[0].y, layout.fields[1].y, 'country/quality not on one row');
    assert.ok(Math.abs(layout.fields[0].w - layout.fields[1].w) <= 1, 'country/quality widths differ');

    // A search with no match shows the honest empty state inside the column,
    // and its action brings the whole catalog back.
    await catalog.locator('.live-search input').fill('zzzz لا نتائج');
    await catalog.waitForSelector('.live-empty');
    const empty = await catalog.evaluate(() => {
      const shell = document.querySelector('main.live-page').getBoundingClientRect();
      const node = document.querySelector('.live-empty');
      const box = node.getBoundingClientRect();
      const button = node.querySelector('.live-button').getBoundingClientRect();
      const heading = node.querySelector('h2');
      return {
        shell: { left: shell.left, right: shell.right },
        x: box.x, right: box.right, h: box.height,
        title: heading.textContent.trim(),
        titleFits: heading.scrollWidth <= heading.clientWidth + 1,
        buttonInside: button.left >= box.left && button.right <= box.right && button.bottom <= box.bottom,
        buttonHeight: button.height,
      };
    });
    assert.equal(empty.title, 'لا توجد قنوات مطابقة');
    assert.ok(empty.x >= empty.shell.left - 1 && empty.right <= empty.shell.right + 1, 'empty state escapes the content column');
    assert.equal(empty.titleFits, true, 'empty state title overflows');
    assert.equal(empty.buttonInside, true, 'empty state action escapes the card');
    assert.ok(empty.buttonHeight >= 44, 'empty state action below 44px touch target');
    assert.ok(empty.h <= (width < 500 ? 812 : 900) * 0.6, `empty state too tall: ${empty.h}px`);
    await catalog.locator('.live-empty .live-button').click();
    await catalog.waitForSelector('.live-card');
    assert.equal(await catalog.locator('.live-empty').count(), 0, 'clearing the search did not restore the catalog');
  });

  await check(`catalog ${width}px: detail panels are stacked blocks, not the Home hero flex row`, async () => {
    await catalog.goto(`${base}/live/layout-1`, { waitUntil: 'networkidle' });
    await catalog.waitForSelector('.live-info-panel');
    const panels = await catalog.evaluate(() => [...document.querySelectorAll('.live-info-panel')].map(node => {
      const cs = getComputedStyle(node);
      const box = node.getBoundingClientRect();
      return { display: cs.display, minHeight: cs.minHeight, overflow: cs.overflow, width: box.width, clipped: node.scrollWidth > node.clientWidth + 1 };
    }));
    assert.ok(panels.length >= 2);
    for (const panel of panels) {
      assert.equal(panel.display, 'block', 'detail panel inherited the Home flex row');
      assert.ok(panel.minHeight === '0px' || panel.minHeight === 'auto', `detail panel inherited the Home hero height: ${panel.minHeight}`);
      assert.equal(panel.overflow, 'visible');
      assert.equal(panel.clipped, false, 'detail panel clips its content');
    }
  });
  await ctx.close();
}

// The shared dock and stylesheet must not regress the other sections.
const context = await browser.newContext({ viewport: { width: 390, height: 844 }, isMobile: true, hasTouch: true });
const page = await context.newPage();
page.on('pageerror', error => pageErrors.push(`regression: ${error.message}`));
await page.addInitScript(() => { localStorage.setItem('cloudplay-language', 'ar'); localStorage.setItem('cloudplay-theme', 'dark'); });
const dockRoutes = new Set(['/', '/movies', '/series', '/live', '/favorites', '/settings']);
for (const route of ['/', '/movies', '/series', '/my-tv', '/tv-sources', '/settings', '/favorites']) {
  await check(`regression ${route}: renders, dock intact, no overflow, content clear at bottom`, async () => {
    const response = await page.goto(base + route, { waitUntil: 'networkidle' });
    assert.equal(response?.status(), 200);
    await page.waitForSelector('.cp-nav-bar');
    await page.waitForTimeout(300);
    const state = await page.evaluate(() => ({
      overflow: document.documentElement.scrollWidth - window.innerWidth,
      labels: [...document.querySelectorAll('.cp-nav-label')].filter(node => node.getBoundingClientRect().width > 8 && node.scrollHeight > node.clientHeight + 1).length,
      capsule: !!document.querySelector('.cp-nav-btn.cp-nav-active'),
      capsuleLabelVisible: (() => {
        const label = document.querySelector('.cp-nav-btn.cp-nav-active .cp-nav-label');
        if (!label) return false;
        const rect = label.getBoundingClientRect();
        return rect.width > 8 && getComputedStyle(label).opacity !== '0';
      })(),
    }));
    assert.ok(state.overflow <= 1, `${route} overflow ${state.overflow}px`);
    assert.equal(state.labels, 0, `${route} has clipped dock labels`);
    // Only the six dock destinations get the active capsule by design.
    assert.equal(state.capsule, dockRoutes.has(route), `${route} active-capsule state changed`);
    if (state.capsule) assert.equal(state.capsuleLabelVisible, true, `${route} active capsule lost its label`);
    await page.evaluate(() => window.scrollTo({ top: document.documentElement.scrollHeight, behavior: 'instant' }));
    await settleScroll(page);
    const covered = await page.evaluate(dockTop => [...document.querySelectorAll('main a, main button')]
      .filter(node => node.getBoundingClientRect().bottom > dockTop + 1 && node.getBoundingClientRect().height > 0)
      .map(node => (node.textContent || node.tagName).trim().slice(0, 30)), await page.evaluate(DOCK_TOP));
    assert.deepEqual(covered, [], `${route} content under the dock at max scroll: ${covered.join(', ')}`);
  });
}
await context.close();

await check('no uncaught page errors during the whole matrix', async () => {
  assert.deepEqual(pageErrors, []);
});

await browser.close();
console.log(`\n${passed} passed, ${failed} failed\n`);
process.exit(failed ? 1 : 0);
