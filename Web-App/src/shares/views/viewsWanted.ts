/** The guest's wishlist: the owner's entries and, for one set, its market history and the catalog's facts;
 * never an alert, an account or a note. */
import { pageFrom } from '../../infra/page';
import type { Query } from '../../contract';
import { notFound } from '../../infra/errorTexts';
import type { SharesContext } from '../context';
import type { Guest } from '../guest';
import { guestHistory } from './views';
import { amount, image, ownerCurrency } from './viewsValues';

type WantedRow = Awaited<ReturnType<SharesContext['wanted']['wantedItemsOf']>>[number];
/** `owned` tells whether the owner holds the set: only where the share shows his sets anyway. */
const guestWantedItem = (w: WantedRow, g: Guest) => ({
  set_number: w.set_number,
  name: w.name,
  year: w.year,
  pieces: w.num_parts,
  condition: w.condition,
  market_price: amount(w.market_price),
  image: image(w),
  num_parts: w.num_parts,
  theme_id: w.theme_id ?? null,
  created_at: w.created_at ?? null,
  currency: w.currency,
  image_url: w.image_url ?? null,
  image_local: w.image_local ?? null,
  owned: g.views.includes('sets') && !!w.owned,
  price_comparison_url: w.price_comparison_url ?? null,
});

export async function guestWanted(k: SharesContext, g: Guest, q: Query<'GET /api/v2/share/wanted'>) {
  const currency = await ownerCurrency(k, g);
  // The filter reads search, condition and sort; the page fields are pageFrom's.
  const { entries, ...page } = pageFrom(await k.wanted.wantedItemsOf([g.owner], undefined, currency, q), q);
  const rows = entries.map(w => guestWantedItem(w, g));
  return { ...page, currency, items: rows, item: rows };
}

/** A set of the wanted list with its market history and the catalog's facts: its entries (one per wanted
 * condition) as the list shows them. The owner may hold the set as well, so the history drops purchase
 * points as for a held set. The catalog is read from the server's tables only, for this set alone. */
export async function guestWantedDetail(k: SharesContext, g: Guest, setNumber: string) {
  const currency = await ownerCurrency(k, g);
  const rows = await k.wanted.wantedItemsOf([g.owner], undefined, currency, { search: setNumber });
  const items = rows.filter(w => w.set_number === setNumber).map(w => guestWantedItem(w, g));
  if (!items.length) notFound('set_not_found');
  const facts = await k.catalog.catalogFacts([g.owner], setNumber);
  const catalog = facts && {
    theme_name: facts.theme_name,
    num_parts: facts.num_parts,
    minifigs: facts.minifigs,
    bricklink_url: facts.bricklink_url,
    price_comparison_url: facts.price_comparison_url,
  };
  return { ...(await guestHistory(k, g, setNumber, true)), items, catalog };
}
