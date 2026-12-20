import { rm } from 'node:fs/promises';
import { resolve } from 'node:path';

await rm(resolve('static/js'), { recursive: true, force: true });
