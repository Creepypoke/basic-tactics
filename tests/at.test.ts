import { expect, test } from 'bun:test';
import { at } from '../src/game/at';

test('at возвращает первый и последний элементы', () => {
    const list = ['a', 'b', 'c'];
    expect(at(list, 0)).toBe('a');
    expect(at(list, 2)).toBe('c');
});

test('at возвращает ложные элементы как есть', () => {
    const list = [0, '', false, null];
    expect(at(list, 0)).toBe(0);
    expect(at(list, 1)).toBe('');
    expect(at(list, 2)).toBe(false);
    expect(at(list, 3)).toBe(null);
});

test('at бросает RangeError на недопустимый индекс', () => {
    const list = [1, 2, 3];
    for (const index of [-1, 3, NaN, 0.5]) {
        expect(() => at(list, index)).toThrow(RangeError);
        expect(() => at(list, index)).toThrow(/index out of range/);
    }
});

test('at бросает на пустом списке', () => {
    expect(() => at([], 0)).toThrow(RangeError);
});
