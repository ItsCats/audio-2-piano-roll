/**
 * The "unslop" look being tried out on Home and the search pages, off unless switched on:
 *   ?look=new      switch it on (remembered on this device)
 *   ?look=classic  back to the current look
 * Made with the unslop design skill by Damir Sokolovsky (@heydamir, CC BY 4.0).
 */
export const LOOK_KEY = 'piano2vision-look';

let on: boolean | null = null;

export function applyLookUrlFlag(search: string) {
  const v = new URLSearchParams(search).get('look');
  try {
    if (v === 'new') localStorage.setItem(LOOK_KEY, 'new');
    else if (v === 'classic') localStorage.removeItem(LOOK_KEY);
  } catch {
    // storage blocked: the flag still works for this page load
  }
  if (v === 'new' || v === 'classic') on = v === 'new';
}

export function newLookOn(): boolean {
  if (on !== null) return on;
  try {
    on = typeof localStorage !== 'undefined' && localStorage.getItem(LOOK_KEY) === 'new';
  } catch {
    on = false;
  }
  return on;
}
