import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach, vi } from 'vitest';
import { rememberDisplay } from './computedStyle';

// Some files run without a page.
if (typeof window !== 'undefined') rememberDisplay(window);
afterEach(cleanup);
// The files of one worker share `process.env`, so a stub left behind reaches the next file.
afterEach(() => void vi.unstubAllEnvs());
