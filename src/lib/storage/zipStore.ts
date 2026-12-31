/**
 * A plain ZIP file without compression, for library backups (backup.ts): written as a list of Blob parts and read with
 * slices, so recordings of any size never have to fit in memory. (fflate, used for small archives, holds everything in
 * memory.) Up to 4 GB: no ZIP64.
 */

export interface ZipEntry {
  name: string;
  data: Blob;
}

/** the most a ZIP without ZIP64 can hold, with room for its lists of files */
export const ZIP_MAX_BYTES = 0xffffffff - 64 * 1024 * 1024;
const CHUNK = 4 * 1024 * 1024;

const TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

/** The checksum of a Blob, read a piece at a time. `onBytes` gets the size of each piece; it may throw to stop. */
export async function crc32(data: Blob, onBytes: (n: number) => void = () => {}): Promise<number> {
  let c = 0xffffffff;
  for (let at = 0; at < data.size; at += CHUNK) {
    const b = new Uint8Array(await data.slice(at, at + CHUNK).arrayBuffer());
    for (let i = 0; i < b.length; i++) c = TABLE[(c ^ b[i]) & 255] ^ (c >>> 8);
    onBytes(b.length);
  }
  return (c ^ 0xffffffff) >>> 0;
}

/** MS-DOS date and time (local), as ZIP files carry them. */
function dosTime(d: Date): [time: number, date: number] {
  return [(d.getHours() << 11) | (d.getMinutes() << 5) | (d.getSeconds() >> 1), ((Math.max(1980, d.getFullYear()) - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate()];
}

export async function writeZip(entries: readonly ZipEntry[], opts: { now?: Date; onBytes?: (n: number) => void } = {}): Promise<Blob> {
  const [time, date] = dosTime(opts.now ?? new Date());
  const parts: BlobPart[] = [];
  const central: BlobPart[] = [];
  let at = 0;
  let centralSize = 0;
  for (const e of entries) {
    const name = new TextEncoder().encode(e.name);
    const crc = await crc32(e.data, opts.onBytes);
    const head = (sig: number, size: number, from: number) => {
      const v = new DataView(new ArrayBuffer(size));
      v.setUint32(0, sig, true);
      v.setUint16(from, 20, true); // version needed
      v.setUint16(from + 2, 0x0800, true); // names in UTF-8
      v.setUint16(from + 6, time, true);
      v.setUint16(from + 8, date, true);
      v.setUint32(from + 10, crc, true);
      v.setUint32(from + 14, e.data.size, true);
      v.setUint32(from + 18, e.data.size, true);
      v.setUint16(from + 22, name.length, true);
      return v;
    };
    const local = head(0x04034b50, 30, 4);
    const c = head(0x02014b50, 46, 6);
    c.setUint16(4, 20, true); // made by
    c.setUint32(42, at, true);
    parts.push(local.buffer as ArrayBuffer, name, e.data);
    central.push(c.buffer as ArrayBuffer, name);
    at += 30 + name.length + e.data.size;
    centralSize += 46 + name.length;
    if (at > ZIP_MAX_BYTES) throw new Error('This backup would be larger than 4 GB.');
  }
  const end = new DataView(new ArrayBuffer(22));
  end.setUint32(0, 0x06054b50, true);
  end.setUint16(8, entries.length, true);
  end.setUint16(10, entries.length, true);
  end.setUint32(12, centralSize, true);
  end.setUint32(16, at, true);
  return new Blob([...parts, ...central, end.buffer as ArrayBuffer]);
}

export interface ZipFile {
  size: number;
  crc: number;
  /** the file's bytes (a slice of the ZIP: nothing is read yet) */
  open(): Promise<Blob>;
}

const view = async (b: Blob) => new DataView(await b.arrayBuffer());

/** The files in a ZIP made by writeZip (or any without compression), by name. Throws when it isn't one. */
export async function readZip(zip: Blob): Promise<Map<string, ZipFile>> {
  const bad = () => new Error('This file is damaged or incomplete.');
  const tailAt = Math.max(0, zip.size - 22 - 0xffff);
  const tail = await view(zip.slice(tailAt));
  let e = tail.byteLength - 22;
  while (e >= 0 && tail.getUint32(e, true) !== 0x06054b50) e--;
  if (e < 0) throw bad();
  const count = tail.getUint16(e + 10, true);
  const size = tail.getUint32(e + 12, true);
  const from = tail.getUint32(e + 16, true);
  if (from + size > tailAt + e) throw bad();
  const c = await view(zip.slice(from, from + size));
  const files = new Map<string, ZipFile>();
  let p = 0;
  for (let i = 0; i < count; i++) {
    if (p + 46 > c.byteLength || c.getUint32(p, true) !== 0x02014b50) throw bad();
    const method = c.getUint16(p + 10, true);
    const crc = c.getUint32(p + 16, true);
    const bytes = c.getUint32(p + 24, true);
    const nameLen = c.getUint16(p + 28, true);
    const at = c.getUint32(p + 42, true);
    const name = new TextDecoder().decode(new Uint8Array(c.buffer, p + 46, Math.min(nameLen, c.byteLength - p - 46)));
    p += 46 + nameLen + c.getUint16(p + 30, true) + c.getUint16(p + 32, true);
    if (method !== 0) throw new Error('This backup was packed again by another program. Use the file as it was saved.');
    files.set(name, {
      size: bytes,
      crc,
      open: async () => {
        const l = await view(zip.slice(at, at + 30));
        if (l.byteLength < 30 || l.getUint32(0, true) !== 0x04034b50) throw bad();
        const start = at + 30 + l.getUint16(26, true) + l.getUint16(28, true);
        if (start + bytes > zip.size) throw bad();
        return zip.slice(start, start + bytes);
      },
    });
  }
  return files;
}
