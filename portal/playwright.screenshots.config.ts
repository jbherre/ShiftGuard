import { defineConfig } from '@playwright/test';
import base from './playwright.config.js';

// `npm run screenshots`: the images of the documentation, always from the real interface.
export default defineConfig({ ...base, testDir: 'screenshots' });
