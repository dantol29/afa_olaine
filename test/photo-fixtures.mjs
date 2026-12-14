// Invented photos with hidden notes, built byte by byte, for the tests of the clean-up of old photos
// (scripts/photo-location.test.mjs). No real place, person or camera: every value is made up.
import { pngCrc } from "../src/lib/photo-location.mjs";

const text = (value) => Buffer.from(value, "latin1");

function u16(value) {
  const buffer = Buffer.alloc(2);
  buffer.writeUInt16BE(value);
  return buffer;
}

function u32(value) {
  const buffer = Buffer.alloc(4);
  buffer.writeUInt32BE(value);
  return buffer;
}

/** One big-endian directory entry; `value` is the 4-byte field (the value itself or its offset). */
const entry = (tag, type, count, value) => Buffer.concat([u16(tag), u16(type), u32(count), value]);
const segment = (marker, payload) => Buffer.concat([Buffer.from([0xff, marker]), u16(payload.length + 2), payload]);
const ORIENTATION = entry(0x0112, 3, 1, Buffer.from([0, 6, 0, 0]));

/** Invented coordinates as rationals. */
export const LATITUDE = Buffer.concat([0x1a2b3c4d, 1, 0x2b3c4d5e, 1, 0x3c4d5e6f, 1].map(u32));

/** EXIF (big-endian) with an orientation and a GPS directory holding a latitude. */
function tiffWithGps() {
  const gpsAt = 8 + 2 + 2 * 12 + 4;
  const latitudeAt = gpsAt + 2 + 2 * 12 + 4;
  return Buffer.concat([
    text("MM"), u16(42), u32(8),
    u16(2), ORIENTATION, entry(0x8825, 4, 1, u32(gpsAt)), u32(0),
    u16(2), entry(0x0001, 2, 2, text("N\0\0\0")), entry(0x0002, 5, 3, u32(latitudeAt)), u32(0),
    LATITUDE,
  ]);
}

/** EXIF with an orientation and an IPTC field (33723) naming an invented town, no GPS. */
function tiffWithIptcField() {
  const iptc = text("\x1c\x02\x5a\0\x0dInventedtown");
  const valueAt = 8 + 2 + 2 * 12 + 4;
  return Buffer.concat([text("MM"), u16(42), u32(8), u16(2), ORIENTATION, entry(0x83bb, 7, iptc.length, u32(valueAt)), u32(0), iptc]);
}

const exifSegment = (tiff) => segment(0xe1, Buffer.concat([text("Exif\0\0"), tiff]));
const SCAN = Buffer.concat([segment(0xda, text("scan")), Buffer.from([1, 2, 0xff, 0x00, 3, 4])]);
const jpeg = (...beforeScan) => Buffer.concat([Buffer.from([0xff, 0xd8]), ...beforeScan, SCAN, Buffer.from([0xff, 0xd9])]);

function chunk(type, body) {
  const named = Buffer.concat([text(type), body]);
  return Buffer.concat([u32(body.length), named, u32(pngCrc(named))]);
}
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);

/** Each kind of file the clean-up meets, with its expected group: a, b, c, or "clean" (nothing to change). */
export const PHOTOS = {
  "articles/gps.jpg": { group: "a", bytes: jpeg(exifSegment(tiffWithGps())) },
  "players/xmp-author.jpg": { group: "b", bytes: jpeg(segment(0xe1, text('http://ns.adobe.com/xap/1.0/\0<x:xmpmeta dc:creator="Invented Author"/>'))) },
  "players/iptc-in-exif.jpg": { group: "b", bytes: jpeg(exifSegment(tiffWithIptcField())) },
  "partners/comment.png": { group: "b", bytes: Buffer.concat([PNG_SIGNATURE, chunk("IHDR", text("invented head")), chunk("tEXt", text("Comment\0Inventedville")), chunk("IDAT", text("invented picture")), chunk("IEND", Buffer.alloc(0))]) },
  "events/webp-gps.webp": { group: "a", bytes: webp(chunk4("EXIF", tiffWithGps())) },
  "events/tail-trick.jpg": { group: "b", limited: true, bytes: Buffer.concat([jpeg(), ...Array.from({ length: 1000 }, () => Buffer.from([0xff, 0xd8, 0xff, 0xd8]))]) },
  "clubs/clean.jpg": { group: "clean", bytes: jpeg(segment(0xe2, text("ICC_PROFILE\0\x01\x01invented colour profile"))) },
  "homepage/animation.gif": { group: "c", bytes: text("GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;") },
  "notes.txt": { group: "c", bytes: text("an invented note, not a photo") },
};

function chunk4(type, body) {
  return Buffer.concat([text(type), Buffer.from([body.length & 0xff, (body.length >> 8) & 0xff, 0, 0]), body, Buffer.alloc(body.length % 2)]);
}

function webp(...chunks) {
  const body = Buffer.concat([text("WEBP"), chunk4("VP8 ", text("invented picture")), ...chunks]);
  const size = Buffer.alloc(4);
  size.writeUInt32LE(body.length);
  return Buffer.concat([text("RIFF"), size, body]);
}

/** Another photo with a place, for a file added after the copy. */
export const LATE_PHOTO = jpeg(exifSegment(tiffWithGps()), segment(0xe2, text("ICC_PROFILE\0\x01\x01late")));
