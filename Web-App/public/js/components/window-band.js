// Two measurements of a windowed list (windowed-rows.js) that need none of its state: how far the drawn
// band may reach, and which drawn entries the screen shows.

/**
 * At most `max` entries, trimmed from the end farther from the row in the middle of the band.
 * @param {number[]} rowStart the first entry of each visual row, and the count at the end
 * @param {number} u0 @param {number} u1 the rows [u0, u1) the band wants
 * @param {number} middle the row in the middle of the band
 * @param {number} max
 */
export function cappedRows(rowStart, u0, u1, middle, max) {
  const start = (/** @type {number} */ u) => rowStart[u] ?? 0;
  while (start(u1) - start(u0) > max && u1 - u0 > 1) {
    if (middle - u0 > u1 - 1 - middle) u0++;
    else u1--;
  }
  return { u0, u1 };
}

/**
 * The first and last of the drawn entries the band shows; [0, -1] for none.
 * @param {HTMLElement[]} drawn elements carrying data-win, in order
 * @param {{ lo: number, hi: number }} band
 * @returns {[number, number]}
 */
export function entriesInBand(drawn, { lo, hi }) {
  const seen = drawn
    .filter(el => {
      const r = el.getBoundingClientRect();
      return r.bottom > lo && r.top < hi;
    })
    .map(el => Number(el.dataset.win));
  return seen.length ? [seen[0] ?? 0, seen.at(-1) ?? 0] : [0, -1];
}
