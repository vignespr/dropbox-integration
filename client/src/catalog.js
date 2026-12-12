// The scanned catalogue lives in the browser (the server keeps no state). sessionStorage keeps it
// across reloads of this tab and drops it when the tab closes.
const KEY = "dbx-catalog-v1";

export function loadCatalog() {
  try {
    const saved = JSON.parse(sessionStorage.getItem(KEY));
    if (!saved || !Array.isArray(saved.styles)) return null;
    // Catalogues saved before multi-folder scans had a single "root".
    return { ...saved, roots: saved.roots || (saved.root ? [saved.root] : []) };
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
      JSON.stringify({ accountId: session.catalogAccount, roots: session.roots, styles: session.styles, selected: [...selected] }),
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
