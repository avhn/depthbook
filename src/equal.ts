export function hasEqualValues(previous: object, next: object) {
  return Reflect.ownKeys({ ...previous, ...next }).every((key) =>
    Object.is(Reflect.get(previous, key), Reflect.get(next, key)),
  );
}

// Lists and plain objects count by their values, everything else by its identity.
export function isEqual(previous: unknown, next: unknown): boolean {
  if (Object.is(previous, next)) return true;
  if (!(previous instanceof Object && next instanceof Object)) return false;
  const kind: unknown = Object.getPrototypeOf(previous);
  const keys = Reflect.ownKeys(previous);
  return (
    (kind === Object.prototype || kind === Array.prototype) &&
    kind === Object.getPrototypeOf(next) &&
    // To an adapter, undefined can be something else than nothing.
    keys.length === Reflect.ownKeys(next).length &&
    keys.every(
      (key) =>
        Object.hasOwn(next, key) && isEqual(Reflect.get(previous, key), Reflect.get(next, key)),
    )
  );
}
