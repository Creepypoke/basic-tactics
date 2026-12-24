import { spawnSync } from 'node:child_process';

const current = spawnSync('git', ['config', '--local', '--get', 'core.hooksPath'], { encoding: 'utf8' });
if (current.status !== 0 && current.status !== 1) throw new Error(current.stderr || 'Не удалось прочитать Git config');
const hooksPath = current.stdout.trim();
if (hooksPath && hooksPath !== '.githooks') {
    throw new Error(`Уже настроен core.hooksPath=${hooksPath}; подключите .githooks/pre-push вручную`);
}
const result = spawnSync('git', ['config', '--local', 'core.hooksPath', '.githooks'], { stdio: 'inherit' });
if (result.status !== 0) throw new Error('Не удалось установить Git hooks');
console.log('Git hooks pre-commit и pre-push установлены для этого репозитория');
