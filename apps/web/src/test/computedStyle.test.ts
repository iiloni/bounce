import { afterEach, describe, expect, it } from 'vitest';

afterEach(() => {
  document.head.replaceChildren();
  document.body.replaceChildren();
});

/** Adds a stylesheet that shows or hides something, after which every answer is jsdom's own. */
function addStyles(css: string) {
  const style = document.createElement('style');
  style.textContent = css;
  document.head.append(style);
}

const shown = () =>
  Array.from(document.body.querySelectorAll('*'), (element) => {
    const { display, visibility } = getComputedStyle(element);
    return `${(element.cloneNode() as Element).outerHTML} ${display} ${visibility}`;
  });

const TAGS =
  'a article aside button caption col colgroup datalist dd details dialog div dl dt embed fieldset ' +
  'form h1 h2 header img input label legend li main nav noscript ol option output p rt ruby section ' +
  'select slot span summary table tbody td template textarea tfoot th thead title tr ul';
/** What can change how one of these is displayed. */
const ATTRIBUTES = [
  'hidden="until-found"',
  'open',
  'popover',
  'type="hidden"',
  'type="radio"',
  'style="display: grid"',
  'style="display: none"',
  'style="visibility: hidden"',
];

describe('the display and visibility that tests read', () => {
  it('are those that jsdom works out', () => {
    // Made one by one, as the parser would move or drop parts of a table that stand alone.
    const add = (tag: string, attributes = '') => {
      const holder = document.createElement('div');
      holder.innerHTML = `<div ${attributes}></div>`;
      const element = document.createElement(tag);
      for (const { name, value } of holder.firstElementChild!.attributes) {
        element.setAttribute(name, value);
      }
      document.body.append(element);
    };
    for (const tag of TAGS.split(' ')) {
      add(tag);
      add(tag, 'hidden');
    }
    for (const tag of ['details', 'dialog', 'input', 'p', 'tr']) {
      for (const attributes of ATTRIBUTES) add(tag, attributes);
    }
    document.body.append(document.createElementNS('http://www.w3.org/2000/svg', 'title'));
    const remembered = shown();
    expect(new Set(remembered.map((line) => line.split(' ').at(-2))).size).toBeGreaterThan(10);
    addStyles('.none { display: none }');
    expect(remembered).toEqual(shown());
  });

  it('follow an element that changes', () => {
    document.body.innerHTML = '<div><p>Text</p></div>';
    const [outer, inner] = document.querySelectorAll<HTMLElement>('div, p');
    const style = getComputedStyle(inner!);
    expect([style.display, style.visibility]).toEqual(['block', 'visible']);
    inner!.hidden = true;
    outer!.style.visibility = 'hidden';
    expect(getComputedStyle(inner!).display).toBe('none');
    expect(getComputedStyle(inner!).getPropertyValue('visibility')).toBe('hidden');
  });

  it('heed a stylesheet of the page, but not one for scrollbars alone', () => {
    document.body.innerHTML = '<p class="none">Text</p>';
    addStyles('p::-webkit-scrollbar { display: none }');
    expect(getComputedStyle(document.querySelector('p')!).display).toBe('block');
    addStyles('.none { display: none }');
    expect(getComputedStyle(document.querySelector('p')!).display).toBe('none');
  });

  it('come with the rest of the style', () => {
    document.body.innerHTML = '<p style="color: red">Text</p>';
    expect(document.querySelector('p')).toHaveStyle({ color: 'rgb(255, 0, 0)' });
  });
});
