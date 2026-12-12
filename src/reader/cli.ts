#!/usr/bin/env node
// discord-read command-line entry point.

import { main } from "./main.js";

process.exitCode = await main(process.argv.slice(2));
