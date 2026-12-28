import { chmodSync, copyFileSync } from 'node:fs'

/* The kit is read as text, so it goes along as it was written. */
copyFileSync(new URL('../src/make/kit.js', import.meta.url), new URL('../dist/make/kit.js', import.meta.url))
chmodSync(new URL('../dist/cli/main.js', import.meta.url), 0o755)
