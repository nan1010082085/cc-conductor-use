#!/usr/bin/env node
import { main } from '../dist/cli.js';

main().catch((e) => {
  console.error(String(e.message || e));
  process.exit(1);
});
