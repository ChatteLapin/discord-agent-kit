#!/usr/bin/env node
// discord-shot command-line entry point.

import { main } from './main.js';

// Interrupted: let the command remove the browser and its temporary files first.
const stop = new AbortController();
let code: number | undefined;
for (const [signal, exitCode] of [['SIGINT', 130], ['SIGTERM', 143]] as const) {
  process.once(signal, () => {
    code = exitCode;
    stop.abort();
    process.stdin.destroy();
  });
}

const result = await main(process.argv.slice(2), { signal: stop.signal });
process.exitCode = code ?? result;
