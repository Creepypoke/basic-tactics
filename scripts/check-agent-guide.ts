// Памятка для агентов пересказывает GDD, поэтому правка GDD без правки памятки считается ошибкой.
// Запуск: bun run guide:check [база], по умолчанию origin/main.
import { spawnSync } from 'node:child_process';

const base = process.argv[2] ?? 'origin/main';
// Сравнение с рабочей копией: незакоммиченные правки тоже учитываются. Удалённая памятка не считается обновлённой.
const diff = spawnSync('git', ['diff', '--name-only', '--no-renames', '--diff-filter=d', '--merge-base', base], {
    encoding: 'utf8'
});
if (diff.status !== 0) throw new Error(diff.stderr || `Не удалось сравнить изменения с ${base}`);
const changed = diff.stdout.split('\n');
if (changed.includes('GDD.md') && !changed.includes('public/agent.txt')) {
    console.error('GDD.md изменён, а public/agent.txt нет. Обновите памятку для агентов по новым правилам.');
    process.exit(1);
}
