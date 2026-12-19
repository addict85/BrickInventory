/**
 * The PDF viewer can zoom — and loses neither the position nor
 * the left half of the page while doing so.
 *
 * Counter-checks (seen red, each alone): the anchor line `container.scrollTop = docY * target - ay;`
 * removed → red “the anchor holds …”; the generation check `if (gen !== pdfviewerState.zoomGen) {` in pdfviewer.js
 * replaced by `if (false) {` → red “a render that runs across a zoom is discarded”; `margin:0 auto`
 * removed from `.pdf-page-ph` in styles.css → red “placeholder carries the auto margins” (08.12.2026).
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { moduleWindow } = require('../helpers/bundle');
const { sleep } = require('../helpers/time');

const CONTAINER_W = 600;
const CONTAINER_H = 400;
const PAGE_W = 595,
  PAGE_H = 842; // A4 at scale 1, that is how PDF.js delivers it
const PAGES = 20;

// The placeholder's look comes from styles.css (.pdf-page-ph); jsdom resolves it in getComputedStyle.
const CSS = fs.readFileSync(path.join(__dirname, '..', '..', 'public', 'styles.css'), 'utf8');

/** A workbench with the real viewer module (pdfviewer.js and its gestures) in it. */
async function workbench() {
  const w = moduleWindow(
    { viewer: 'generic/pdfviewer.js', registry: 'core/registry.js' },
    {
      html: `<!doctype html><html><head><style>${CSS}</style></head><body>
    <div id="pdf-viewer-modal">
      <div id="pdf-viewer-title"></div>
      <button id="pdf-viewer-zoom-out"></button>
      <button id="pdf-viewer-zoom">100%</button>
      <button id="pdf-viewer-zoom-in"></button>
      <a id="pdf-viewer-download" download href="#"></a>
      <div id="pdf-viewer-loading"></div>
      <div id="pdf-viewer-pages"></div>
    </div></body></html>`,
    },
  );

  // Dimensions and scroll positions by hand — jsdom computes no layout.
  const container = w.document.getElementById('pdf-viewer-pages');
  let rollX = 0,
    rollY = 0;
  Object.defineProperty(container, 'clientWidth', { get: () => CONTAINER_W, configurable: true });
  Object.defineProperty(container, 'clientHeight', { get: () => CONTAINER_H, configurable: true });
  Object.defineProperty(container, 'scrollLeft', {
    get: () => rollX,
    set: v => {
      rollX = Math.max(0, v);
    },
    configurable: true,
  });
  Object.defineProperty(container, 'scrollTop', {
    get: () => rollY,
    set: v => {
      rollY = Math.max(0, v);
    },
    configurable: true,
  });

  /**
   * Staged IntersectionObserver — jsdom has none.
   */
  /** @type {number[]} */
  const observed = [];
  let visiblePages = new Set([1, 2]);
  w.IntersectionObserver = class {
    constructor(/** @type {(entries: { target: Element, isIntersecting: boolean }[]) => void} */ cb) {
      this.cb = cb;
      this.targets = new Set();
    }
    observe(/** @type {HTMLElement} */ el) {
      const n = parseInt(String(el.dataset.page), 10);
      this.targets.add(el);
      observed.push(n);
      // disconnect() cancels the registration, a later observe() applies again
      // — hence the TARGET is checked here and not a switch on the
      // observer. With a switch it stayed silent forever after the first zoom,
      // and three cases turned red without anything missing in the viewer.
      setTimeout(() => {
        if (this.targets.has(el)) this.cb([{ target: el, isIntersecting: visiblePages.has(n) }]);
      }, 0);
    }
    disconnect() {
      this.targets.clear();
    }
  };

  // Staged PDF.js. `anhalten` lets render jobs hang until they are
  // explicitly released — this way the case can be built in which
  // zooming happens during a running render.
  /** @type {{ free: (value?: unknown) => void, width: number }[]} */
  const openRender = [];
  /** @type {{ isEvalSupported?: boolean, enableScripting?: boolean }[]} */
  const options = [];
  /** @type {unknown[]} */
  const backgrounds = [];
  let pause = false;
  w.pdfjsLib = {
    getDocument(/** @type {{ isEvalSupported?: boolean, enableScripting?: boolean }} */ o) {
      options.push(o);
      return {
        promise: Promise.resolve({
          numPages: PAGES,
          getPage() {
            return Promise.resolve({
              getViewport(/** @type {{ scale: number }} */ { scale }) {
                return { width: PAGE_W * scale, height: PAGE_H * scale };
              },
              render(/** @type {{ viewport: { width: number }, background: unknown }} */ { viewport, background }) {
                backgrounds.push(background);
                if (!pause) return { promise: Promise.resolve(), cancel() {} };
                /** @type {(value?: unknown) => void} */
                let free = () => {};
                const p = new Promise(r => {
                  free = r;
                });
                openRender.push({ free, width: Math.round(viewport.width) });
                return {
                  promise: p,
                  cancel() {
                    free();
                  },
                };
              },
            });
          },
          destroy() {},
        }),
      };
    },
  };

  /** The actions as the dispatcher finds them in the registry. @type {Record<string, Function>} */
  const actions = new Proxy({}, { get: (_o, name) => w.__modules.registry.resolveAction(String(name)) });
  w.openPdfViewer = w.__modules.viewer.openPdfViewer;

  await w.openPdfViewer('/data/instructions/BI-3004.pdf', 'Test');
  await sleep(40);

  return {
    w,
    container,
    actions,
    sleep,
    observed,
    openRender,
    options,
    backgrounds,
    set pause(/** @type {boolean} */ v) {
      pause = v;
    },
    set visible(/** @type {Iterable<number>} */ v) {
      visiblePages = new Set(v);
    },
    factor: () => parseFloat(w.document.getElementById('pdf-viewer-zoom').textContent) / 100,
    placeholder: () => [...container.querySelectorAll('.pdf-page-ph')],
    /** Where in the document lies the middle of the viewport — in units of zoom 1? */
    place() {
      const f = parseFloat(w.document.getElementById('pdf-viewer-zoom').textContent) / 100;
      return (container.scrollTop + CONTAINER_H / 2) / f;
    },
  };
}

// Counter-check (measured 02.11.2026): isEvalSupported deleted in pdfviewer.js
// → red.
test('PDF.js loads without eval and without scripts in the PDF', async () => {
  const b = await workbench();
  assert.equal(b.options.length, 1);
  assert.equal(b.options[0].isEvalSupported, false);
  assert.equal(b.options[0].enableScripting, false);
});

test('zoom in the PDF viewer', async t => {
  await t.test('the initial state is 100 % and the minus button is disabled', async () => {
    const b = await workbench();
    assert.equal(b.factor(), 1);
    assert.equal(
      b.w.document.getElementById('pdf-viewer-zoom-out').disabled,
      true,
      '1x is the lower stop — there is nothing to see below it.',
    );
    assert.equal(b.placeholder().length, PAGES);
  });

  await t.test('placeholder carries the auto margins', async () => {
    const b = await workbench();
    const style = b.w.getComputedStyle(b.placeholder()[0]);
    assert.equal(style.marginLeft, 'auto');
    assert.equal(style.marginRight, 'auto');
  });

  await t.test('zooming in enlarges the page and reports the factor', async () => {
    const b = await workbench();
    const prior = parseFloat(b.placeholder()[0].style.width);
    b.actions.pdfZoomIn();
    await b.sleep(40);
    assert.equal(b.factor(), 1.25);
    const later = parseFloat(b.placeholder()[0].style.width);
    assert.ok(Math.abs(later / prior - 1.25) < 0.01, `Placeholder went from ${prior} to ${later} — that is not 1.25x.`);
  });

  await t.test('the stops hold', async () => {
    const b = await workbench();
    for (let i = 0; i < 25; i++) b.actions.pdfZoomIn();
    await b.sleep(40);
    assert.equal(b.factor(), 5, 'oberer Anschlag');
    assert.equal(b.w.document.getElementById('pdf-viewer-zoom-in').disabled, true);
    for (let i = 0; i < 25; i++) b.actions.pdfZoomOut();
    await b.sleep(40);
    assert.equal(b.factor(), 1, 'unterer Anschlag');
    assert.equal(b.w.document.getElementById('pdf-viewer-zoom-out').disabled, true);
  });

  await t.test('the anchor holds: the same spot stays in the middle', async () => {
    const b = await workbench();
    b.container.scrollTop = 7000;
    const prior = b.place();
    b.actions.pdfZoomIn();
    await b.sleep(40);
    const later = b.place();
    assert.ok(
      Math.abs(later - prior) < 1,
      `The spot moved from ${prior.toFixed(1)} to ${later.toFixed(1)} ` +
        `(${Math.abs(later - prior).toFixed(1)} units). When zooming ` +
        `the point in the middle of the viewport should stay put.`,
    );
  });

  await t.test('after zooming the visible pages are re-rendered', async () => {
    const b = await workbench();
    const prior = b.observed.length;
    b.actions.pdfZoomIn();
    await b.sleep(40);
    assert.equal(
      b.observed.length,
      prior + PAGES,
      'An IntersectionObserver does NOT report by itself when an ' +
        'observed element only changes its size. Without a new observe() ' +
        'the visible pages would stay empty after zooming.',
    );
    assert.ok(b.placeholder()[0].querySelector('canvas'), 'Page 1 is visible and should have a canvas again.');
  });

  /**
   * A render runs asynchronously. If zooming happens meanwhile, the
   * placeholder has a different size when it finishes — the old canvas
   * would have no business being there any more.
   *
   * @returns {Promise<{ hang: number[], oldWidths: number[], want: number }>} widths of the canvases that hang at the end.
   */
  async function staleRender() {
    const b = await workbench();
    b.pause = true;
    b.actions.pdfZoomIn(); // stage 1: jobs stay hanging
    await b.sleep(40);
    assert.ok(b.openRender.length > 0, 'The workbench does not hold a job — the case measures nothing.');
    const old = b.openRender.splice(0);
    const oldWidths = old.map(r => r.width);

    b.actions.pdfZoomIn(); // stage 2: while stage 1 is still running
    await b.sleep(40);
    // First let the NEW ones finish, then the old ones. Exactly this
    // order is the damage case: the old pass has less to
    // render and regularly comes last at strong zoom. The other way round
    // the new one cleans up behind it, and the error would stay invisible.
    for (const r of b.openRender) r.free();
    await b.sleep(30);
    for (const r of old) r.free();
    await b.sleep(40);

    const hang = b
      .placeholder()
      .map(ph => {
        const c = ph.querySelector('canvas');
        return c ? c.width : 0;
      })
      .filter(Boolean);
    return { hang, oldWidths, want: Math.round(parseFloat(b.placeholder()[0].style.width)) };
  }

  await t.test('a render that runs across a zoom is discarded', async () => {
    const r = await staleRender();
    const stale = r.hang.filter(w => w !== r.want);
    assert.deepEqual(
      stale,
      [],
      `Canvases with the old resolution (${r.oldWidths.join(', ')}px) hang in ` +
        `placeholders that are now ${r.want}px wide. They are stretched ` +
        `— and the new pass turns back at the top because a canvas is already there. ` +
        `The page would stay coarse. The generation counter in _renderPdfPage guards against that.`,
    );
  });

  await t.test('Ctrl + wheel zooms, the wheel alone does not', async () => {
    const b = await workbench();
    /** @param {boolean} ctrl */
    const rad = ctrl =>
      b.container.dispatchEvent(
        new b.w.WheelEvent('wheel', {
          deltaY: -120,
          ctrlKey: ctrl,
          clientX: 300,
          clientY: 200,
          bubbles: true,
          cancelable: true,
        }),
      );
    rad(false);
    await b.sleep(40);
    assert.equal(b.factor(), 1, 'Without a modifier key the wheel keeps scrolling.');
    rad(true);
    await b.sleep(40);
    assert.equal(b.factor(), 1.25);
  });

  await t.test('the listeners only hang once, even after opening several times', async () => {
    const b = await workbench();
    for (let i = 0; i < 5; i++) {
      b.actions.closePdfViewer();
      await b.w.openPdfViewer('/data/instructions/BI-3004.pdf', 'Test');
      await b.sleep(40);
    }
    b.container.dispatchEvent(
      new b.w.WheelEvent('wheel', {
        deltaY: -120,
        ctrlKey: true,
        clientX: 300,
        clientY: 200,
        bubbles: true,
        cancelable: true,
      }),
    );
    await b.sleep(40);
    assert.equal(
      b.factor(),
      1.25,
      'One wheel turn caused more than one step — then every ' + 'opened PDF collects another listener.',
    );
  });
});

// Counter-check (measured 08.11.2026, again 08.12.2026 on the class): `.pdf-page-ph` in styles.css given
// `background:#fff` → red „placeholder is dimmed“; `background: '#fff'` deleted from render() → red
// „page stays white“.
test('placeholder is dimmed, the rendered page stays white', async () => {
  const b = await workbench();
  const reason = b.w.getComputedStyle(b.placeholder()[0]).backgroundColor;
  assert.ok(
    reason && !/^(#fff|#ffffff|white|rgb\(255, ?255, ?255\))$/i.test(reason),
    `placeholder is dimmed (${reason})`,
  );
  assert.ok(b.backgrounds.length > 0, 'it was rendered');
  assert.ok(
    b.backgrounds.every(h => h === '#fff'),
    'page stays white',
  );
});
