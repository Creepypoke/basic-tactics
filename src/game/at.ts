export function at<T>(list: readonly T[], index: number): T {
    // noUncheckedIndexedAccess types the read as T | undefined even after the range guard.
    const value = Number.isInteger(index) && index >= 0 && index < list.length ? list[index] : undefined;
    if (value === undefined) throw new RangeError(`at(${index}): index out of range (length ${list.length})`);
    return value;
}
