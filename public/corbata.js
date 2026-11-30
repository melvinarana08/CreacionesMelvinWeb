export const CORBATA = 'Corbata';

const sizes = ['Infantil', 'Juvenil'];
const infantil = { oldSize: 'S', size: 'Infantil' };
const legacy = new Map([
  ['corbata infatil', infantil],
  ['corbata infantil', infantil],
  ['corbata juvenil', { oldSize: 'M', size: 'Juvenil' }],
]);

const key = (value) => typeof value === 'string' ? value.trim().toLowerCase() : '';

export const isCorbata = (name) => key(name) === 'corbata';
export const legacyCorbataVariant = (name) => legacy.get(key(name));
export const corbataSize = (size) => sizes.find((option) => key(option) === key(size)) ?? null;

/** Merge legacy rows only when their variants and prices can be carried over exactly. */
export function consolidateCorbataCatalog(catalog) {
  const ties = catalog.filter((product) => isCorbata(product.name) || legacyCorbataVariant(product.name));
  if (!ties.some((product) => legacyCorbataVariant(product.name))) return catalog;

  const prices = new Map();
  for (const product of ties) {
    const variant = legacyCorbataVariant(product.name);
    if (variant && product.sizes.length !== 1) return catalog;
    for (const { size, priceCents } of product.sizes) {
      const option = variant
        ? (key(size) === key(variant.oldSize) ? variant.size : null)
        : corbataSize(size);
      if (!option || (prices.has(option) && prices.get(option) !== priceCents)) return catalog;
      prices.set(option, priceCents);
    }
  }

  const tie = {
    name: CORBATA,
    sizes: sizes.filter((size) => prices.has(size)).map((size) => ({ size, priceCents: prices.get(size) })),
  };
  const merged = new Set(ties);
  return catalog.flatMap((product) => {
    if (product === ties[0]) return [tie];
    return merged.has(product) ? [] : [product];
  });
}
