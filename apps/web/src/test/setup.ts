import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { rememberDisplay } from './computedStyle';

// Some files run without a page.
if (typeof window !== 'undefined') rememberDisplay(window);
afterEach(cleanup);
