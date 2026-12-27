import type { Battle } from './state';

// Завершение активации без клетки (TURN-02): доступно только после начала первого раунда.
export const endsActivation = true;

export function available(state: Battle): boolean {
    return state.round > 0;
}

// Активацию закрывает play() событием ActivationEnded; самому действию делать нечего.
export function resolve(): void {}
