#!/usr/bin/env node
import { rmSync } from 'node:fs';
import { join } from 'node:path';

rmSync(join(process.cwd(), 'build'), { recursive: true, force: true });
console.log('Removed build/');
