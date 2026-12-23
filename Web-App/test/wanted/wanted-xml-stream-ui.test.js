/**
 * Reading a BrickLink wanted list (views/wanted/wanted-xml.js) over its NDJSON stream in jsdom: the
 * progress lines fill the bar, blank and broken lines are skipped, a report cut across two chunks still
 * arrives, the summary names every stage of the run, writing reports the counts, a refused run is
 * shown, and a click beside the dialog closes it.
 *
 * Counter-checks (19.12.2026, each alone, bundle rebuilt):
 *   A  in readStream() `rest = lines.pop() ?? ''` → `rest = ''` → red: “the stream fills the bar …”
 *      (the report cut across chunks is lost)
 *   D  readReally() never sets `write=1` → red: “writing reports the counts”
 *
 * Counter-checks (19.12.2026, intended):
 *   B  the `catch { continue; }` for broken lines removed → red: same test
 *   C  drawSummary() without the Rebrickable abort line → red: same test
 *   E  readReally() without showError on a refusal → red: “a refused run is shown”
 */
const test = require('node:test');
const assert = require('node:assert/strict');
const { openUi, viewMounted, waitFor } = require('../helpers/ui');

const PREVIEW = {
  success: true,
  preview: true,
  parsed: 4,
  items: [{ kind: 'part', bl_id: '3001', state: 'mapped' }],
  levels: { mapped: 2, rebrickable: 1 },
  foreign_types: { S: 1, B: 2 },
  rebrickable: { asked: 3, found: 1, aborted: 'quota' },
  corrections: { rejected: [{ index: 0 }] },
  aborted: true,
  created: 0,
  topped_up: 0,
  failed: 0,
};
const WRITTEN = {
  ...PREVIEW,
  preview: false,
  aborted: false,
  rebrickable: /** @type {null} */ (null),
  corrections: /** @type {null} */ (null),
  foreign_types: {},
  items: [
    { kind: 'part', bl_id: '3001' },
    { kind: 'fig', bl_id: 'sw0001' },
    { kind: 'set', bl_id: '10294-1' },
  ],
  created: 2,
  topped_up: 1,
  failed: 1,
};

/** A response whose body arrives in the given chunks. @param {string[]} chunks */
function streamed(chunks) {
  const enc = new TextEncoder();
  let i = 0;
  return {
    ok: true,
    status: 200,
    headers: { get: () => 'application/x-ndjson' },
    body: {
      getReader: () => ({
        read: async () =>
          i < chunks.length ? { value: enc.encode(chunks[i++]), done: false } : { value: undefined, done: true },
      }),
    },
    json: async () => ({}),
  };
}

/** @param {(url: string) => object} answer */
async function open(answer) {
  const o = await openUi({}, { before: w => (w.TextDecoder ??= TextDecoder) });
  /** @type {string[]} */
  const urls = [];
  const before = o.w.fetch;
  o.w.fetch = (/** @type {string} */ url, /** @type {any} */ opt) => {
    if (!String(url).includes('/wanted-list/import/xml')) return before(url, opt);
    urls.push(String(url));
    return Promise.resolve(answer(String(url)));
  };
  // The field of the import page, which comes with its own part.
  await viewMounted(o.w, 'data');
  // The dialog joins with its part; an action of the part loads it, as the dispatcher does for any button.
  const loader = o.d.createElement('button');
  loader.dataset.click = 'closeWantedXml';
  o.d.body.append(loader);
  loader.click();
  await waitFor(() => !!o.d.getElementById('wanted-xml-bar'));
  loader.remove();
  const field = o.d.getElementById('wanted-xml-data');
  Object.defineProperty(field, 'files', { configurable: true, value: [new o.w.File(['<INVENTORY/>'], 'liste.xml')] });
  return { ...o, urls, choose: () => field.dispatchEvent(new o.w.Event('change', { bubbles: true })) };
}
const report = (/** @type {import('../helpers/ui').UiDocument} */ d) =>
  d.getElementById('wanted-xml-report').textContent;

test('the stream fills the bar, skips broken lines and names every stage', async () => {
  /** @type {string[]} */
  const widths = [];
  const json = JSON.stringify(PREVIEW);
  const o = await open(() =>
    streamed([
      `${JSON.stringify({ progress: { phase: 'rebrickable', done: 1, total: 4 } })}\n\n{not json\n`,
      json.slice(0, 20),
      json.slice(20),
    ]),
  );
  const bar = o.d.getElementById('wanted-xml-bar');
  new o.w.MutationObserver(() => widths.push(bar.style.width)).observe(bar, { attributes: true });
  try {
    o.d.getElementById('wanted-rb').checked = true;
    o.choose();
    assert.ok(await waitFor(() => /4/.test(report(o.d)) && /S=1, B=2/.test(report(o.d))), report(o.d));
    assert.match(o.urls[0], /rebrickable=1/);
    assert.match(report(o.d), /3 → 1/);
    assert.ok(widths.includes('25%'), `the bar filled: ${widths.join(',')}`);
    assert.equal(o.d.getElementById('wanted-xml-progress').hidden, true, 'the bar goes when done');
  } finally {
    o.w.close();
  }
});

test('writing reports the counts; a click beside the dialog closes it', async () => {
  const o = await open(url => {
    const body = /write=1/.test(url)
      ? WRITTEN
      : {
          ...PREVIEW,
          rebrickable: /** @type {null} */ (null),
          aborted: false,
          corrections: /** @type {null} */ (null),
        };
    return { ok: true, status: 200, headers: { get: () => 'application/json' }, json: async () => body };
  });
  try {
    o.choose();
    assert.ok(await waitFor(() => /4/.test(report(o.d))));
    o.d.querySelector('[data-click="writeWantedXml"]').click();
    assert.ok(await waitFor(() => /2 hinzugefügt, 1 aktualisiert/.test(o.d.getElementById('toasts').textContent)));
    assert.match(o.urls.at(-1) ?? '', /write=1/);
    const modal = o.d.getElementById('wanted-xml-modal');
    modal.dispatchEvent(new o.w.MouseEvent('click', { bubbles: true }));
    assert.equal(modal.classList.contains('open'), false);
  } finally {
    o.w.close();
  }
});

test('a refused run is shown', async () => {
  const o = await open(() => ({
    ok: false,
    status: 400,
    headers: { get: () => 'application/json' },
    json: async () => ({ success: false, error: 'Keine Wanted-Liste', code: 'xml_invalid' }),
  }));
  try {
    o.choose();
    assert.ok(await waitFor(() => o.d.getElementById('toasts').textContent.includes('Keine Wanted-Liste')));
    assert.equal(report(o.d), '');
  } finally {
    o.w.close();
  }
});
