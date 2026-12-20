import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';

await Promise.all([
    rm(resolve('static/js/generated'), { recursive: true, force: true }),
    rm(resolve('static/js/types.js'), { force: true }),
]);
