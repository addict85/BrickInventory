/** What the images read from higher areas: an image is only needed by whoever holds, wishes for or watches the
 * set (src/wanted/readPort.ts); the CDN address of a local image comes from the catalog rows
 * (src/catalog/readPort.ts). Without imports so that repositories may read it. */
type AccountFilter = `= $${number}` | `= ANY($${number})`;

export interface ImagesReadContract {
  countedSets(accounts?: AccountFilter): string;
  CDN_FOR_IMAGE_MASTER: string;
}
