// Добавляет blocking="render" скрипту в dist/index.html: первый кадр ждёт интерфейс, а не показывает один фон.
// Иначе порядок кадров случаен и LCP в Lighthouse скачет от 0,9 до 3,9 с. Bun удаляет этот атрибут при сборке.
/// <reference types="node" />
import { readFileSync, writeFileSync } from 'node:fs';

const path = 'dist/index.html';
const html = readFileSync(path, 'utf8');
const updated = html.replace('<script type="module"', '<script type="module" blocking="render"');
if (updated === html) throw new Error(`Не найден модульный скрипт в ${path}`);
writeFileSync(path, updated);
