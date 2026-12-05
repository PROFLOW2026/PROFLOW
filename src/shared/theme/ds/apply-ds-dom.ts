import { dsStylesheetPath, type DsPreference } from './resolve';

const SHEET_ATTR = 'data-pf-ds-sheet';

function removeExtraDsSheets(keep: Element | null): void {
  document.querySelectorAll(`link[${SHEET_ATTR}]`).forEach((node) => {
    if (node !== keep) node.remove();
  });
}

export function applyDsToDocument(ds: DsPreference): void {
  if (typeof document === 'undefined') return;
  document.documentElement.dataset.pfDs = ds;
  // ThemeBootScript injects the sheet in <head> before paint; reuse it instead of duplicating.
  const existing = document.querySelector(`link[${SHEET_ATTR}]`);
  const href = dsStylesheetPath(ds);
  if (!href) {
    removeExtraDsSheets(null);
    return;
  }
  const head = document.head ?? document.documentElement;
  if (existing instanceof HTMLLinkElement) {
    if (existing.getAttribute('href') !== href) existing.href = href;
    if (existing.getAttribute(SHEET_ATTR) !== ds) existing.setAttribute(SHEET_ATTR, ds);
    // Re-append so DS tokens win over later style/theme chunks of equal specificity.
    head.appendChild(existing);
    removeExtraDsSheets(existing);
    return;
  }
  const link = document.createElement('link');
  link.rel = 'stylesheet';
  link.href = href;
  link.setAttribute(SHEET_ATTR, ds);
  head.appendChild(link);
  removeExtraDsSheets(link);
}
