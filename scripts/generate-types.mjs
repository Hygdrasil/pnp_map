import { spawnSync } from 'node:child_process';
import { resolve } from 'node:path';

const result = spawnSync('cargo', ['test', '--bin', 'pnp_map'], {
    cwd: resolve('.'),
    env: {
        ...process.env,
        TS_RS_EXPORT_DIR: resolve('frontend/src/generated'),
        TS_RS_IMPORT_EXTENSION: 'js',
    },
    stdio: 'inherit',
});

if (result.error) throw result.error;
if (result.status !== 0) process.exit(result.status ?? 1);
