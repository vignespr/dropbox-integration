// The scanned catalogue lives in the browser (the server keeps no state). sessionStorage keeps it
// across reloads of this tab and drops it when the tab closes.
const KEY = "dbx-catalog-v1";

export function loadCatalog() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    return saved && Array.isArray(saved.styles) ? saved : null;
  } catch {
    return null;
  }
}

export function saveCatalog(session, selected) {
  try {
    if (!session.catalogAccount || !session.styles.length) {
      sessionStorage.removeItem(KEY);
      return;
    }
    sessionStorage.setItem(
      KEY,
      JSON.stringify({ accountId: session.catalogAccount, root: session.root, styles: session.styles, selected: [...selected] }),
    );
  } catch {
    // Storage full or unavailable: the app still works, a reload just loses the catalogue.
  }
}

export function clearCatalog() {
  try {
    sessionStorage.removeItem(KEY);
  } catch {}
}
