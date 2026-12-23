export function hasEqualValues(
  previous: object,
  next: object,
  compare: typeof Object.is = Object.is,
) {
  return Reflect.ownKeys({ ...previous, ...next }).every((key) =>
    compare(Reflect.get(previous, key), Reflect.get(next, key)),
  );
}

// Lists and plain objects count by their values, everything else by its identity.
export function isEqual(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (!(previous instanceof Object && next instanceof Object)) return false;
  const kind: unknown = Object.getPrototypeOf(previous);
  return (
    (kind === Object.prototype || kind === Array.prototype) &&
    kind === Object.getPrototypeOf(next) &&
    // To an adapter, undefined can be something else than nothing.
    Reflect.ownKeys(previous).length === Reflect.ownKeys(next).length &&
    hasEqualValues(previous, next, isEqual)
  );
}
