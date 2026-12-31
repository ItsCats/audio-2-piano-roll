/** The library backup: every song in one file and back, nothing overwritten, damaged and foreign files refused. */
import 'fake-indexeddb/auto';
import { unzipSync } from 'fflate';
import { beforeEach, describe, expect, it } from 'vitest';
import type { Song } from '../../src/lib/music/types';
import { demoSong } from '../../src/lib/songs';
import { backupFileName, makeBackup, restoreBackup } from '../../src/lib/storage/backup';
import { addStoredSong, deleteSong, getAudioRecord, getGuitarTrack, getOtherVersion, getSong, getStoredSong, listSummaries, otherKey, recordingBytes, saveAudio, saveGuitarTrack, saveHandVideoBlob, saveSong, type StoredOther } from '../../src/lib/storage/db';
import { crc32, readZip, writeZip } from '../../src/lib/storage/zipStore';

const bytes = (n: number, seed = 1) => Uint8Array.from({ length: n }, (_, i) => (i * 31 + seed * 7) & 255);
const same = async (b: Blob | undefined, u: Uint8Array) => !!b && Buffer.from(await b.arrayBuffer()).equals(Buffer.from(u));
const song = (id: string, title: string, more: Partial<Song> = {}): Song => ({ ...structuredClone(demoSong()), id, title, source: { kind: 'audio', fileName: `${title}.mp3` }, ...more });
const all = { recordings: true, now: new Date(2026, 11, 30, 12) };

async function library() {
  await saveSong(song('a-1', 'Näktergal 夜 / live', { hasAudio: true, hasPosteriors: true, favorite: true }));
  await saveAudio('a-1', new Blob([bytes(100_000)], { type: 'audio/mpeg' }), 'My Song.final.MP3');
  await saveGuitarTrack('a-1', new Blob([bytes(3000, 3)], { type: 'audio/wav' }));
  await saveHandVideoBlob('a-1', new Blob([bytes(5000, 2)], { type: 'video/mp4' }), 'hands.mp4');
  const old: StoredOther = { ...song('a-1', 'old notes'), otherVersion: { role: 'older', at: 5 } };
  await deleteSong('x');
  const cur = (await getStoredSong('a-1'))!;
  await deleteSong('a-1');
  await addStoredSong({ ...cur, other: old });
  await saveSong(song('b-2', 'Näktergal 夜 / live')); // the same title, no recording
}
beforeEach(async () => {
  for (const s of await listSummaries()) await deleteSong(s.id);
});

describe('the ZIP file', () => {
  it('is a normal one that other programs open', async () => {
    const z = await writeZip([{ name: 'a/ü.txt', data: new Blob(['hello']) }, { name: 'empty', data: new Blob([]) }]);
    const files = unzipSync(new Uint8Array(await z.arrayBuffer()));
    expect(Object.keys(files)).toEqual(['a/ü.txt', 'empty']);
    expect(new TextDecoder().decode(files['a/ü.txt'])).toBe('hello');
    expect(await crc32(new Blob(['123456789']))).toBe(0xcbf43926);
    const back = await readZip(z);
    expect(await (await back.get('a/ü.txt')!.open()).text()).toBe('hello');
  });
  it('a cut-off or foreign file is refused', async () => {
    const z = await writeZip([{ name: 'a', data: new Blob([bytes(5000)]) }]);
    await expect(readZip(z.slice(0, 4000))).rejects.toThrow('damaged');
    await expect(readZip(new Blob(['no zip at all, just some words in a file']))).rejects.toThrow('damaged');
  });
});

describe('library backup', () => {
  it('brings back every song with its recording, hands video and other version', async () => {
    await library();
    const before = { a: await getSong('a-1'), b: await getSong('b-2') };
    expect(await recordingBytes()).toBe(108_000);
    const seen: number[] = [];
    const { file, songs } = await makeBackup({ ...all, onProgress: (p) => seen.push(p.fraction) });
    expect(songs).toBe(2);
    expect(seen.at(-1)).toBeCloseTo(1);
    for (const id of ['a-1', 'b-2']) await deleteSong(id);
    expect(await listSummaries()).toEqual([]);

    expect(await restoreBackup(file)).toEqual({ added: 2, here: 0, failed: 0, full: false });
    const a = (await getSong('a-1'))!;
    expect(a).toEqual({ ...before.a, hasPosteriors: false });
    expect((await getSong('b-2'))!.arrangements).toEqual(before.b!.arrangements);
    const rec = (await getAudioRecord('a-1'))!;
    expect([rec.name, rec.type]).toEqual(['My Song.final.MP3', 'audio/mpeg']);
    expect(await same(rec.blob, bytes(100_000))).toBe(true);
    expect(await same((await getStoredSong('a-1'))!.hands!.blob, bytes(5000, 2))).toBe(true);
    expect(await same(await getGuitarTrack('a-1'), bytes(3000, 3))).toBe(true);
    await deleteSong('a-1');
    expect(await getGuitarTrack('a-1')).toBeUndefined();
    await restoreBackup(file);
    expect((await getOtherVersion('a-1'))).toMatchObject({ id: otherKey('a-1'), title: 'old notes', otherVersion: { role: 'older', at: 5 } });
    expect((await listSummaries()).map((s) => s.id).sort()).toEqual(['a-1', 'b-2']);
  });

  it('never changes a song that is already here', async () => {
    await library();
    const { file } = await makeBackup(all);
    await saveSong({ ...(await getSong('b-2'))!, title: 'Edited since' });
    await deleteSong('a-1');
    expect(await restoreBackup(file)).toEqual({ added: 1, here: 1, failed: 0, full: false });
    expect((await getSong('b-2'))!.title).toBe('Edited since');
  });

  it('without recordings the songs know they have none', async () => {
    await library();
    const { file } = await makeBackup({ ...all, recordings: false });
    expect(file.size).toBeLessThan(await makeBackup(all).then((b) => b.file.size - 100_000));
    for (const id of ['a-1', 'b-2']) await deleteSong(id);
    await restoreBackup(file);
    expect((await getSong('a-1'))!.hasAudio).toBe(false);
    expect(await getAudioRecord('a-1')).toBeUndefined();
    expect(await getGuitarTrack('a-1')).toBeUndefined();
  });

  it('a damaged recording leaves only that song out', async () => {
    await library();
    const { file } = await makeBackup(all);
    const b = new Uint8Array(await file.arrayBuffer());
    const at = Buffer.from(b).indexOf(Buffer.from(bytes(200)));
    b[at + 50] ^= 1;
    for (const id of ['a-1', 'b-2']) await deleteSong(id);
    expect(await restoreBackup(new Blob([b]))).toEqual({ added: 1, here: 0, failed: 1, full: false });
    expect(await getSong('a-1')).toBeUndefined();
  });

  it('refuses other files, and keeps out what a made-up backup could do', async () => {
    await expect(restoreBackup(new Blob(['{"format":"pianovision-project"}']))).rejects.toThrow('isn’t a Piano2Vision backup');
    await expect(restoreBackup(await writeZip([{ name: 'other.txt', data: new Blob(['x']) }]))).rejects.toThrow('isn’t a Piano2Vision backup');
    const make = (songs: unknown[], version = 1) =>
      writeZip([
        { name: 'backup.json', data: new Blob([JSON.stringify({ format: 'piano2vision-library', version, songs: songs.map((_, i) => ({ song: `${i}` })) })]) },
        ...songs.map((s, i) => ({ name: `${i}`, data: new Blob([JSON.stringify(s)]) })),
      ]);
    await expect(restoreBackup(await make([], 2))).rejects.toThrow('newer version');
    const r = await restoreBackup(await make([song('ok', 'ok', { thumbnail: 'https://elsewhere.example/seen.png' }), song('x:previous', 'bad id'), { id: 'z' }, null]));
    expect(r).toEqual({ added: 1, here: 0, failed: 3, full: false });
    expect((await getSong('ok'))!.thumbnail).toBeUndefined();
  });

  it('can be stopped, and names its file by the day', async () => {
    await library();
    const ac = new AbortController();
    ac.abort();
    await expect(makeBackup({ ...all, signal: ac.signal })).rejects.toMatchObject({ name: 'AbortError' });
    expect(backupFileName(new Date(2026, 0, 5))).toBe('Piano2Vision-backup-2026-01-05.p2v');
  });
});
