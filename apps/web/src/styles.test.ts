import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Color, contrast, over, type Scheme, tokenColor } from './test/colors';

const css = readFileSync(resolve(import.meta.dirname, 'styles.css'), 'utf8');
const color = (name: string, scheme: Scheme) => tokenColor(css, name, scheme);

/** What text sits on, glass and tints as they are painted (docs/branding.md, "Application palette"). */
function surfaces(scheme: Scheme): Record<string, Color> {
  const page = color('background', scheme);
  const card = color('card', scheme);
  const glass = color('glass', scheme);
  return {
    'the page': page,
    'a card': card,
    'a popover': color('popover', scheme),
    'glass over the page': over(glass, page),
    'glass over a card': over(glass, card),
    'a settings card': over({ ...color('foreground', scheme), alpha: 0.05 }, page),
    '`--secondary`': color('secondary', scheme),
    '`--accent`': color('accent', scheme),
  };
}

describe.each(['light', 'dark'] as const)('text in the %s theme', (scheme) => {
  it.each(['foreground', 'muted-foreground', 'destructive'])('--%s is readable', (token) => {
    for (const [name, surface] of Object.entries(surfaces(scheme)))
      expect(contrast(color(token, scheme), surface), `on ${name}`).toBeGreaterThanOrEqual(4.5);
  });

  it('keeps a destructive menu item readable on its own tint', () => {
    const ink = color('destructive', scheme);
    const chosen = over({ ...ink, alpha: 0.1 }, color('popover', scheme));
    expect(contrast(ink, chosen)).toBeGreaterThanOrEqual(4.5);
  });
});
