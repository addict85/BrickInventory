/** Image addresses and gaps of the catalog rows, filled by the catalog sync above; the catalog owns
 * the rows, so the sync calls in here. */
export {
  rememberSetImageLocal,
  fillSetGaps,
  replacePartColorsImage,
  forgetLocalImage,
  CATALOGS_WITH_IMAGE,
} from './repository/catalogImages';
