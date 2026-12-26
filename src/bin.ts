#!/usr/bin/env node
import { run } from "./cli.js";

// Executable entry point installed by the `bin` field of package.json.
process.exitCode = await run(process.argv.slice(2), {
  stdout: process.stdout,
  stderr: process.stderr,
});
