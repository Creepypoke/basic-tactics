// The engine tsconfig excludes the DOM lib, but structuredClone is a standard
// global in browsers, Bun and Node; declare it instead of pulling in the DOM lib.
declare function structuredClone<T>(value: T): T;
