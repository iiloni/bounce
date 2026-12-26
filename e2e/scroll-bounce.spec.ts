import { addDays, dateInZone } from '../packages/shared/src/engine/dates.ts';
import { expect, type Locator, test } from './fixtures';
import { addTracker, signUp, tracker } from './helpers';

/**
 * Moves the soft keyboard over its frames as the Android app does (`lib/keyboard.ts`), with the
 * focused field kept in view while it rises. Counts the bounces of `viewport` that start
 * meanwhile and just after, and how much of the field is then hidden.
 */
function moveKeyboard(viewport: Locator, from: number, to: number) {
  return viewport.evaluate(
    async (element, { from, to }) => {
      const field = document.activeElement;
      if (!field || !element.contains(field)) throw new Error('No field has focus');
      const frame = () => new Promise<number>((resolve) => requestAnimationFrame(resolve));
      const bounces = new Set<Animation>();
      const path: string[] = [];
      const began = await frame();
      let shown = from;
      for (let now = began; now - began < 900; now = await frame()) {
        const height = from + (to - from) * Math.min((now - began) / 285, 1);
        document.documentElement.style.setProperty('--keyboard', `${height}px`);
        if (height > shown) field.scrollIntoView({ block: 'nearest' });
        shown = height;
        path.push(`${element.scrollTop}/${element.clientHeight}/${element.scrollHeight}`);
        for (const child of element.children)
          for (const animation of child.getAnimations())
            if (animation.effect instanceof KeyframeEffect && animation.effect.composite === 'add')
              bounces.add(animation);
      }
      const inside = element.getBoundingClientRect();
      const { top, bottom } = field.getBoundingClientRect();
      const hidden = Math.max(0, inside.top - top, bottom - inside.bottom);
      return { bounces: bounces.size, hidden, path: path.join(' ') };
    },
    { from, to },
  );
}

test('a sheet stays still and shows its field as the phone keyboard opens', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Only a phone has a keyboard that shrinks the sheet.');
  await page.setViewportSize({ width: 360, height: 640 });
  await signUp(page);
  await addTracker(page, 'Bed sheets', 14, addDays(dateInZone(new Date(), 'UTC'), -20));
  // A touch screen logs a past date by a long-press.
  await tracker(page, 'Bed sheets')
    .getByText(/overdue/)
    .hover();
  await page.mouse.down();
  const sheet = page.getByRole('dialog', { name: 'Log past date' });
  await expect(sheet).toBeVisible();
  await page.mouse.up();
  await sheet.getByLabel('Note').focus();
  const viewport = sheet.locator('[data-slot="scroll-area-viewport"]');
  // Up, away, and up again, now from where the first time left the sheet.
  for (const [from, to] of [
    [0, 320],
    [320, 0],
    [0, 320],
  ] as const) {
    const { bounces, hidden, path } = await moveKeyboard(viewport, from, to);
    expect(bounces, `Scrolled ${path}`).toBe(0);
    if (to > 0) expect(hidden, `Scrolled ${path}`).toBeLessThan(1);
  }
});
