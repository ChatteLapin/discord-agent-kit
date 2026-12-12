#!/usr/bin/env node
// discord-read command-line entry point.

import { main } from "./main.js";

// The reader of our output may stop early (`discord-read x | head`). That is not an error:
// stop quietly instead of crashing with an unhandled EPIPE.
for (const stream of [process.stdout, process.stderr]) {
  stream.on("error", (err: NodeJS.ErrnoException) => {
    if (err.code === "EPIPE") process.exit(0);
    throw err;
  });
}

process.exitCode = await main(process.argv.slice(2));
