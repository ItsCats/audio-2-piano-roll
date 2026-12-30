/** File-name text helpers (no imports, so the import and export code can both use them). */

/** A file name that saves everywhere (iPhone Files included): no path or escape characters. */
export function safeName(s: string): string {
  return decodePercents(s).replace(/[\\/:*?"<>|%#\u0000-\u001f]+/g, '').replace(/\s+/g, ' ').trim().slice(0, 80).trim() || 'piano2vision';
}

/** "%5BLive%5D%20Song" (a name copied from a web address) → "[Live] Song". */
export function decodePercents(s: string): string {
  if (!/%[0-9a-f]{2}/i.test(s)) return s;
  try {
    return decodeURIComponent(s);
  } catch {
    // a stray % : decode the escapes that are whole characters, one by one
    return s.replace(/(%[0-9a-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
  }
}
