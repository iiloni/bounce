/** All that decides `display` in jsdom's own stylesheet, beside what `isPlain` leaves to jsdom. */
const kindOf = (element: Element) =>
  `${element.namespaceURI} ${element.localName} ${element.getAttribute('hidden')} ${element.getAttribute('type')}`;

/** Whether nothing but its kind decides how an element is displayed. */
const isPlain = (element: Element) =>
  !element.hasAttribute('style') &&
  !element.hasAttribute('popover') &&
  !/^(dialog|summary)$/.test(element.localName);

/** Whether an element or one around it could be invisible: by its own style, or as part of a table. */
function mayBeInvisible(element: Element) {
  for (let at: Element | null = element; at; at = at.parentElement) {
    if (at.getAttribute('style')?.includes('visibility')) return true;
    if (at.hasAttribute('hidden') && /^(col|t)/.test(at.localName)) return true;
  }
  return false;
}

const sheets = new WeakMap<CSSStyleSheet, { rules: number; shows: boolean }>();

/** Whether a stylesheet of the page says how an element is displayed, and not just its scrollbar. */
function showsOrHides(sheet: CSSStyleSheet) {
  const rules = sheet.cssRules.length;
  let known = sheets.get(sheet);
  if (known?.rules !== rules) {
    const shows = Array.from(sheet.cssRules).some(
      ({ cssText }) =>
        /\b(display|visibility)\s*:/.test(cssText) && !/^[^{,]*::[\w-]+\s*\{/.test(cssText),
    );
    known = { rules, shows };
    sheets.set(sheet, known);
  }
  return known.shows;
}

/**
 * Makes finding things by role cheap. Each `getByRole` asks for the `display` and `visibility` of
 * everything it passes, and jsdom answers by matching its whole built-in stylesheet, for every
 * element again after each change to the page. That was up to half the time of a test that draws a
 * large page, and what stretched the longest past their time limit on a busy machine.
 *
 * Unless a stylesheet of the page shows or hides something, elements of one kind are all displayed
 * alike, so jsdom is asked once for each kind. Everything else still comes from jsdom.
 */
export function rememberDisplay(window: Window & typeof globalThis) {
  const compute = window.getComputedStyle.bind(window);
  const displays = new Map<string, string>();

  function displayOf(element: Element) {
    if (!isPlain(element)) return compute(element).display;
    const kind = kindOf(element);
    let display = displays.get(kind);
    if (display === undefined) {
      display = compute(element).display;
      displays.set(kind, display);
    }
    return display;
  }

  window.getComputedStyle = (element, pseudo) => {
    const { isConnected, ownerDocument } = element;
    if (pseudo || !isConnected || Array.from(ownerDocument.styleSheets).some(showsOrHides)) {
      return compute(element, pseudo);
    }
    const read = (property: string) => {
      if (property === 'display') return displayOf(element);
      if (property === 'visibility' && !mayBeInvisible(element)) return 'visible';
      return compute(element).getPropertyValue(property);
    };
    return new Proxy({} as CSSStyleDeclaration, {
      get(_, key) {
        if (key === 'getPropertyValue') return read;
        if (key === 'display' || key === 'visibility') return read(key);
        const style = compute(element);
        const value = Reflect.get(style, key);
        return typeof value === 'function' ? value.bind(style) : value;
      },
    });
  };
}
