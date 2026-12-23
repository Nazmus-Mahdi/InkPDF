// Shared by capture.mjs and scenes.mjs.
import { chromium } from 'playwright-core';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
export const here = path.dirname(fileURLToPath(import.meta.url));
export const root = path.resolve(here, '..', '..');
/** A browser nobody sees: it prints the sample papers and draws the finished pictures. */
export const browser = () => chromium.launch({ channel: 'msedge', headless: true });
export const url = p => 'file:///' + p.replace(/\\/g, '/');
