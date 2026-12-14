// Removes where a photo was taken, and nothing else: orientation, date, camera and colour profile stay, and the
// picture is not re-encoded. Plain byte work, since the hosting cannot run sharp. The one implementation for the site
// (src/lib/uploads.ts cleans every upload) and for the clean-up of photos uploaded before it
// (scripts/photo-location.mjs), which runs under bare Node on the host: plain JavaScript with no imports, for that
// reason. Both get the same bytes for the same file.
//
// EXIF loses its GPS directory (the pointer, the entries and the values they point at) and the XMP, IPTC and Photoshop
// fields (tags 700, 33723, 34377) with their data. XMP segments are dropped whole (they may name the place under
// several prefixes and be split over segments, and nothing that must stay lives only there), and so are the
// Photoshop/IPTC blocks, which name the city and country. PNG loses every text chunk, whatever its name.
// Whatever cannot be read for certain is dropped rather than kept.
//
// The work per file is bounded by volume, never by time (a slow host must give the same bytes): at most
// MAX_ENTRIES directory entries are read in one file, thumbnails included; thumbnails nest at most MAX_NESTING deep;
// at most MAX_TAIL_STARTS false picture starts after a JPEG are looked at, and the rest of the tail is blanked. A block
// not read to its end is dropped whole. The result is a fixed point: cleaning it again changes nothing, so a second
// run of the clean-up finds nothing. When a file reads inconsistently (a second pass would change it again), every
// EXIF block is dropped whole instead.

const EXIF_HEADER = "Exif\0";
/** "Exif\0" and one more byte come before the TIFF block. */
const EXIF_PREFIX_LENGTH = 6;
const XMP_HEADERS = "http://ns.adobe.com/";

const TAG_GPS_IFD = 0x8825;
const TAG_EXIF_IFD = 0x8769;
const TAG_THUMBNAIL_OFFSET = 0x0201;
const TAG_THUMBNAIL_LENGTH = 0x0202;
/** Fields that hold a whole metadata block: XMP (700), IPTC (33723) and Photoshop (34377). */
const METADATA_BLOCK_TAGS = new Set([0x02bc, 0x83bb, 0x8649]);
/** GPSLatitude and GPSLongitude: a GPS directory with either names the place. */
const GPS_COORDINATE_TAGS = new Set([0x0002, 0x0004]);
const ENTRY_LENGTH = 12;
/** Bytes per value of each TIFF field type (1 BYTE … 13 IFD). */
const TYPE_SIZES = { 1: 1, 2: 1, 3: 2, 4: 4, 5: 8, 6: 1, 7: 1, 8: 2, 9: 4, 10: 8, 11: 4, 12: 8, 13: 4 };
/** More directories than any camera writes; a longer chain is treated as damaged. */
const MAX_DIRECTORIES = 16;
/** Directory entries read in one file, thumbnails included: cameras write a few hundred. */
const MAX_ENTRIES = 1 << 17;
/** A thumbnail's EXIF may hold a thumbnail of its own; deeper than this is dropped. */
const MAX_NESTING = 2;
/** False picture starts looked at after a JPEG; phones append two or three real pictures. */
const MAX_TAIL_STARTS = 16;
const JPEG_START = Buffer.from([0xff, 0xd8, 0xff]);

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_TEXT_CHUNKS = new Set(["tEXt", "zTXt", "iTXt"]);

export const NOT_A_PHOTO = "Attēlam jābūt JPEG, PNG vai WebP formātā.";

/**
 * The budget and findings of one cleaning of one file.
 * @typedef {{ entriesLeft: number, tailStartsLeft: number, strict: boolean, gps: boolean, limited: boolean }} Work
 */

/** @param {boolean} strict @returns {Work} */
function newWork(strict) {
  return { entriesLeft: MAX_ENTRIES, tailStartsLeft: MAX_TAIL_STARTS, strict, gps: false, limited: false };
}

/**
 * Takes the GPS directory and the metadata block fields out of a TIFF block (the body of EXIF), in place. Every read
 * and write stays inside `tiff`. False when the block cannot be read for certain, or not within the budget: the
 * caller then drops all of it.
 * @param {Buffer} tiff @param {Work} work @param {number} depth @returns {boolean}
 */
function scrubTiff(tiff, work, depth) {
  if (work.strict || depth > MAX_NESTING) return false;
  const order = tiff.toString("latin1", 0, 2);
  if (tiff.length < 8 || (order !== "II" && order !== "MM")) return false;
  const little = order === "II";
  const u16 = (/** @type {number} */ at) => (little ? tiff.readUInt16LE(at) : tiff.readUInt16BE(at));
  const u32 = (/** @type {number} */ at) => (little ? tiff.readUInt32LE(at) : tiff.readUInt32BE(at));
  const setU16 = (/** @type {number} */ at, /** @type {number} */ value) => (little ? tiff.writeUInt16LE(value, at) : tiff.writeUInt16BE(value, at));
  if (u16(2) !== 42) return false;

  /** Where the directory's entries end, or null when it does not fit in the block or the budget. */
  const readEntries = (/** @type {number} */ directory) => {
    if (directory < 8 || directory + 2 > tiff.length) return null;
    const count = u16(directory);
    const end = directory + 2 + count * ENTRY_LENGTH;
    if (end > tiff.length) return null;
    if (count > work.entriesLeft) {
      work.limited = true;
      return null;
    }
    work.entriesLeft -= count;
    return end;
  };
  /** The stretch an entry's value takes outside the entry: a range, null when it fits in the entry, false when bad. */
  const valueRange = (/** @type {number} */ entry) => {
    const typeSize = TYPE_SIZES[/** @type {keyof typeof TYPE_SIZES} */ (u16(entry + 2))];
    if (!typeSize) return false;
    const size = typeSize * u32(entry + 4);
    if (size <= 4) return null;
    const at = u32(entry + 8);
    if (at < 8 || at + size > tiff.length) return false;
    return [at, at + size];
  };

  /** Byte ranges blanked once the walk is over, merged first so each byte is written once. */
  const ranges = [];
  const gpsDirectories = new Set();
  const readGpsDirectory = (/** @type {number} */ directory) => {
    if (gpsDirectories.has(directory)) return true;
    gpsDirectories.add(directory);
    const end = readEntries(directory);
    if (end === null) return false;
    ranges.push([directory, Math.min(end + 4, tiff.length)]);
    for (let entry = directory + 2; entry < end; entry += ENTRY_LENGTH) {
      if (GPS_COORDINATE_TAGS.has(u16(entry))) work.gps = true;
      const range = valueRange(entry);
      if (range === false) return false;
      if (range) ranges.push(range);
    }
    return true;
  };

  const queue = [u32(4)];
  const seen = new Set();
  while (queue.length > 0) {
    const directory = /** @type {number} */ (queue.shift());
    if (seen.has(directory)) continue;
    seen.add(directory);
    if (seen.size > MAX_DIRECTORIES) return false;
    const end = readEntries(directory);
    if (end === null) return false;
    const next = end + 4 <= tiff.length ? u32(end) : 0;
    if (next) queue.push(next);

    // Kept entries move up over removed ones in one pass; values elsewhere keep their offsets.
    let kept = directory + 2;
    let thumbnailAt = 0;
    let thumbnailLength = 0;
    for (let entry = directory + 2; entry < end; entry += ENTRY_LENGTH) {
      const tag = u16(entry);
      const value = u32(entry + 8);
      if (tag === TAG_GPS_IFD) {
        if (value && !readGpsDirectory(value)) return false;
        continue;
      }
      if (METADATA_BLOCK_TAGS.has(tag)) {
        const range = valueRange(entry);
        if (range === false) return false;
        if (range) ranges.push(range);
        continue;
      }
      if (tag === TAG_EXIF_IFD) queue.push(value);
      if (tag === TAG_THUMBNAIL_OFFSET) thumbnailAt = value;
      if (tag === TAG_THUMBNAIL_LENGTH) thumbnailLength = value;
      if (kept !== entry) tiff.copyWithin(kept, entry, entry + ENTRY_LENGTH);
      kept += ENTRY_LENGTH;
    }
    if (kept !== end) {
      // The next-directory pointer follows the entries; the freed entries at the end are blanked.
      const tail = Math.min(end + 4, tiff.length);
      tiff.copyWithin(kept, end, tail);
      tiff.fill(0, kept + (tail - end), tail);
      setU16(directory, (kept - directory - 2) / ENTRY_LENGTH);
    }
    // A thumbnail is a JPEG of its own and may carry its own EXIF.
    if (thumbnailAt && thumbnailLength && isJpeg(tiff.subarray(thumbnailAt))) {
      walkJpeg(tiff.subarray(thumbnailAt, thumbnailAt + thumbnailLength), 0, work, depth + 1);
    }
  }

  ranges.sort((a, b) => a[0] - b[0]);
  let blankedTo = 0;
  for (const [from, to] of ranges) {
    const start = Math.max(from, blankedTo);
    if (to > start) tiff.fill(0, start, to);
    blankedTo = Math.max(blankedTo, to);
  }
  return true;
}

/**
 * One APP1 segment's payload: the segment keeps its length, so nothing after it moves.
 * @param {Buffer} payload @param {Work} work @param {number} depth
 */
function scrubApp1(payload, work, depth) {
  const header = payload.toString("latin1", 0, XMP_HEADERS.length);
  if (header.toLowerCase().startsWith(EXIF_HEADER.toLowerCase())) {
    if (!scrubTiff(payload.subarray(EXIF_PREFIX_LENGTH), work, depth)) payload.fill(0);
  } else if (header === XMP_HEADERS) {
    payload.fill(0);
  }
}

/** @param {Buffer} data */
function isJpeg(data) {
  return data.length >= 2 && data[0] === 0xff && data[1] === 0xd8;
}

/**
 * Walks the JPEG that starts at `start`, scrubbing its APP1 and APP13 segments when `work` is given (without it, only
 * asks whether this is a whole picture). `end` is after its end marker, or the end of the data when there is none;
 * `clean` says it was a whole, well-formed JPEG.
 * @param {Buffer} data @param {number} start @param {Work | null} work @param {number} depth
 * @returns {{ end: number, clean: boolean }}
 */
function walkJpeg(data, start, work, depth) {
  let at = start + 2;
  let inScan = false;
  let clean = true;
  while (at < data.length) {
    // Only asking whether this is a whole picture: the answer is already no.
    if (!work && !clean) break;
    if (data[at] !== 0xff) {
      // Compressed picture data after the first scan header. Before it, stray bytes that decoders skip.
      const next = data.indexOf(0xff, at);
      const stop = next < 0 ? data.length : next;
      if (!inScan) {
        clean = false;
        if (work) data.fill(0, at, stop);
      }
      at = stop;
      continue;
    }
    let code = at + 1;
    while (data[code] === 0xff) code++;
    if (code >= data.length) break;
    const marker = data[code];
    at = code + 1;
    if (marker === 0xd9) return { end: at, clean: clean && inScan };
    // Stuffed bytes, restart markers and the other markers without a length.
    if (marker === 0x00 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd8)) {
      if (!inScan && marker !== 0x01) clean = false;
      continue;
    }
    if (at + 2 > data.length) break;
    const length = data.readUInt16BE(at);
    if (length < 2) {
      clean = false;
      continue;
    }
    if (at + length > data.length) clean = false;
    const end = Math.min(at + length, data.length);
    if (marker === 0xe1 && work) scrubApp1(data.subarray(at + 2, end), work, depth);
    // APP13: the Photoshop block with IPTC.
    if (marker === 0xed && work) data.fill(0, at + 2, end);
    if (marker === 0xda) inScan = true;
    at = end;
  }
  return { end: data.length, clean: false };
}

/**
 * Phones append to a JPEG: further pictures (depth, gain map), each with metadata of its own, which are scrubbed like
 * the first; and videos or private blocks, which can hold the location and are blanked.
 * @param {Buffer} data @param {Work} work @returns {Buffer}
 */
function scrubJpeg(data, work) {
  let at = walkJpeg(data, 0, work, 0).end;
  let search = at;
  while (at < data.length) {
    const found = data.indexOf(JPEG_START, search);
    if (found < 0) break;
    if (work.tailStartsLeft === 0) {
      work.limited = true;
      break;
    }
    work.tailStartsLeft -= 1;
    if (!walkJpeg(data, found, null, 0).clean) {
      search = found + 1;
      continue;
    }
    data.fill(0, at, found);
    at = search = walkJpeg(data, found, work, 0).end;
  }
  data.fill(0, at);
  return data;
}

const CRC_TABLE = Uint32Array.from({ length: 256 }, (_, byte) => {
  let value = byte;
  for (let bit = 0; bit < 8; bit++) value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
  return value;
});

/** @param {Buffer} data @returns {number} */
export function pngCrc(data) {
  let crc = 0xffffffff;
  for (const byte of data) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

/**
 * PNG has no offsets between chunks, so a chunk that must go is left out. Anything after IEND goes too.
 * @param {Buffer} data @param {Work} work @returns {Buffer}
 */
function scrubPng(data, work) {
  const kept = [data.subarray(0, PNG_SIGNATURE.length)];
  let at = PNG_SIGNATURE.length;
  while (at + 8 <= data.length) {
    const length = data.readUInt32BE(at);
    const type = data.toString("latin1", at + 4, at + 8);
    const end = at + 12 + length;
    if (end > data.length) {
      // A file cut off inside the picture stays as it came; a cut-off anything else may hold metadata.
      if (type === "IDAT") kept.push(data.subarray(at));
      break;
    }
    const body = data.subarray(at + 8, at + 8 + length);
    let keep = true;
    if (type === "eXIf") {
      const hasHeader = body.toString("latin1", 0, EXIF_HEADER.length) === EXIF_HEADER;
      keep = scrubTiff(body.subarray(hasHeader ? EXIF_PREFIX_LENGTH : 0), work, 0);
      if (keep) data.writeUInt32BE(pngCrc(data.subarray(at + 4, at + 8 + length)), at + 8 + length);
    } else if (PNG_TEXT_CHUNKS.has(type)) {
      keep = false;
    }
    if (keep) kept.push(data.subarray(at, end));
    if (type === "IEND") break;
    at = end;
  }
  return Buffer.concat(kept);
}

/**
 * Chunks keep their length (the header's size and flags stay right). Anything after the RIFF's end goes.
 * @param {Buffer} data @param {Work} work @returns {Buffer}
 */
function scrubWebp(data, work) {
  const limit = Math.min(data.length, 8 + data.readUInt32LE(4));
  let at = 12;
  while (at + 8 <= limit) {
    const type = data.toString("latin1", at, at + 4);
    const length = data.readUInt32LE(at + 4);
    const body = data.subarray(at + 8, Math.min(at + 8 + length, limit));
    if (type === "EXIF") {
      const hasHeader = body.toString("latin1", 0, EXIF_HEADER.length) === EXIF_HEADER;
      if (!scrubTiff(body.subarray(hasHeader ? EXIF_PREFIX_LENGTH : 0), work, 0)) body.fill(0);
    } else if (type === "XMP ") {
      body.fill(" ");
    }
    at += 8 + length + (length % 2);
  }
  return data.subarray(0, Math.max(limit, 12));
}

/** @typedef {"jpeg" | "png" | "webp"} PhotoFormat */

/** @param {Uint8Array} data @returns {PhotoFormat | null} */
function photoFormat(data) {
  const bytes = Buffer.from(data.buffer, data.byteOffset, data.byteLength);
  if (isJpeg(bytes)) return "jpeg";
  if (bytes.subarray(0, PNG_SIGNATURE.length).equals(PNG_SIGNATURE)) return "png";
  if (bytes.length >= 12 && bytes.toString("latin1", 0, 4) === "RIFF" && bytes.toString("latin1", 8, 12) === "WEBP") return "webp";
  return null;
}

/** One cleaning of a copy of `file`. @param {Uint8Array} file @param {PhotoFormat} format @param {boolean} strict */
function scrubOnce(file, format, strict) {
  const data = Buffer.from(file);
  const work = newWork(strict);
  const cleaned = format === "jpeg" ? scrubJpeg(data, work) : format === "png" ? scrubPng(data, work) : scrubWebp(data, work);
  return { cleaned, work };
}

/**
 * What cleaning a file does, without touching it: its format (null when it is not JPEG, PNG or WebP: then nothing is
 * cleaned), the cleaned bytes, whether they differ, whether EXIF held GPS coordinates, and whether a work limit
 * applied or the file read inconsistently, so whole blocks were dropped.
 * @param {Uint8Array} file
 * @returns {{ format: PhotoFormat | null, cleaned: Buffer | null, changed: boolean, gps: boolean, limited: boolean }}
 */
export function inspectPhotoLocation(file) {
  const format = photoFormat(file);
  if (!format) return { format: null, cleaned: null, changed: false, gps: false, limited: false };
  let { cleaned, work } = scrubOnce(file, format, false);
  const gps = work.gps;
  let limited = work.limited;
  if (!scrubOnce(cleaned, format, false).cleaned.equals(cleaned)) {
    cleaned = scrubOnce(file, format, true).cleaned;
    limited = true;
  }
  const changed = !cleaned.equals(Buffer.from(file.buffer, file.byteOffset, file.byteLength));
  return { format, cleaned, changed, gps: changed && gps, limited };
}

/**
 * A copy of a JPEG, PNG or WebP file without its location. Any other content is refused (NOT_A_PHOTO), so it is never
 * stored as a photo.
 * @param {Uint8Array} file @returns {Buffer}
 */
export function removePhotoLocation(file) {
  const { cleaned } = inspectPhotoLocation(file);
  if (!cleaned) throw new Error(NOT_A_PHOTO);
  return cleaned;
}
