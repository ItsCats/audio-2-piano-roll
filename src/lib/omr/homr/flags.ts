// SPDX-License-Identifier: AGPL-3.0-or-later
// Part of the homr sheet-music reader (see README.md here); written for Piano2Vision, 2026.
/**
 * Switches for trying the reader on a device, kept in localStorage so they survive moving between
 * pages of the app (an address like /?gpu=off loses its "?gpu=off" when the user taps over to Import):
 *
 * - ?gpu=off: the segmentation stays on the CPU; ?gpu=on: the graphics chip wherever the browser offers
 *   WebGPU, phones and tablets included (without either, computers use it and phones do not: index.ts).
 *   The reader also stores 'stuck' here by itself when a run on the graphics chip stopped answering, so
 *   the next runs use the CPU until ?gpu=on.
 * - ?debug=reader: the import card shows what the reader is doing (step and seconds) for screenshots;
 *   ?debug=off ends it.
 *
 * No other code: main.tsx calls applyReaderUrlFlags before the app starts.
 */

export const HOMR_GPU_KEY = 'piano2vision-homr-gpu';
export const READER_DEBUG_KEY = 'piano2vision-reader-debug';

function store(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // storage blocked: the flag lasts only while the address has it
  }
}

/** Stores ?gpu= and ?debug= from the address. */
export function applyReaderUrlFlags(search: string): void {
  const q = new URLSearchParams(search);
  const gpu = q.get('gpu');
  if (gpu === 'off') store(HOMR_GPU_KEY, 'off');
  else if (gpu === 'on') store(HOMR_GPU_KEY, 'on');
  else if (gpu === 'auto') store(HOMR_GPU_KEY, null);
  const debug = q.get('debug');
  if (debug === 'reader') store(READER_DEBUG_KEY, 'on');
  else if (debug === 'off') store(READER_DEBUG_KEY, null);
}

function read(key: string): string | null {
  try {
    return typeof localStorage === 'undefined' ? null : localStorage.getItem(key);
  } catch {
    return null;
  }
}

/** The graphics chip was turned off: by ?gpu=off, or by the reader after a run that stopped answering. */
export function gpuTurnedOff(): boolean {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('gpu') === 'off') return true;
  const v = read(HOMR_GPU_KEY);
  return v === 'off' || v === 'stuck';
}

/** ?gpu=on: the graphics chip even on a phone or tablet. */
export function gpuForcedOn(): boolean {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('gpu') === 'on') return true;
  return read(HOMR_GPU_KEY) === 'on';
}

export function markGpuStuck(): void {
  store(HOMR_GPU_KEY, 'stuck');
}

export function readerDebug(): boolean {
  if (typeof location !== 'undefined' && new URLSearchParams(location.search).get('debug') === 'reader') return true;
  return read(READER_DEBUG_KEY) === 'on';
}
