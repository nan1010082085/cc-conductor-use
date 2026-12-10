#!/usr/bin/env node
import { main } from '../src/cli.js';

main().catch((e) => {
  console.error(String(e.message || e));
  process.exit(1);
});
