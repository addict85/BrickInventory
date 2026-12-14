/** Manual parts and minifigs as the routes, the wanted-list import and the services take them. Apart from
 * parts.ts and minifigs.ts: every export there is a named schema of the OpenAPI document, and these stay
 * inline in their routes. */
import { z } from 'zod';
import { IDENTIFIER, TEXT } from './base';
import { input } from './input';

/** A manual part as the route, the wanted-list import and the services take it (after the checks). */
export const NewManualPart = z.strictObject({
  part_number: input.itemNumber('part_number'),
  color_id: input.color(),
  color_name: input.text(100),
  color_hex: input.colorCode(),
  quantity: input.pieceCount(),
  condition: input.condition(),
  unit_price: input.money('unit_price'),
  part_name: input.text(200),
  image_url: input.imageUrl(),
  category_name: input.text(100),
  owner_user_id: IDENTIFIER.nullable().optional(),
  storage: TEXT().nullable().optional(),
  acquired_at: TEXT(40).nullable().optional(),
});
export type NewManualPart = z.output<typeof NewManualPart>;

/** A manual minifig as the route, the wanted-list import and the services take it (after the checks). */
export const NewManualMinifig = z.strictObject({
  fig_number: input.itemNumber('fig_number'),
  quantity: input.pieceCount(),
  condition: input.condition(),
  unit_price: input.money('unit_price'),
  fig_name: input.text(200),
  image_url: input.imageUrl(),
  bl_fig_number: input.optionalItemNumber('bl_fig_number'),
  owner_user_id: IDENTIFIER.nullable().optional(),
  storage: TEXT().nullable().optional(),
  acquired_at: TEXT(40).nullable().optional(),
});
export type NewManualMinifig = z.output<typeof NewManualMinifig>;
