import assert from "node:assert/strict";
import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { describe, test } from "node:test";

import { storeUploads } from "@/lib/admin-content-write";
import { inspectPhotoLocation, pngCrc, removePhotoLocation } from "@/lib/photo-location.mjs";
import { saveUploadedPhoto, UPLOADS_ROOT } from "@/lib/uploads";

// Metadata is built here byte by byte, with invented values; sharp (when installed) only confirms that the files still
// decode to the same pixels.

type Order = "II" | "MM";
type Entry = { tag: number; type: number; count: number; data: Buffer | number };

/** Invented coordinates as rationals; no other bytes of a fixture look like them. */
const LATITUDE = [0x1a2b3c4d, 0x01020304, 0x2b3c4d5e, 0x01020305, 0x3c4d5e6f, 0x01020306];
const LONGITUDE = [0x4d5e6f70, 0x01020307, 0x5e6f7081, 0x01020308, 0x6f708192, 0x01020309];
const MODEL = "Testcam Model 7\0";
const TAKEN = "2001:02:03 04:05:06\0";
const ORIENTATION = 6;

function numbers(order: Order, width: 2 | 4, values: number[]): Buffer {
  const buffer = Buffer.alloc(values.length * width);
  values.forEach((value, index) => {
    const at = index * width;
    if (order === "II") buffer.writeUIntLE(value, at, width);
    else buffer.writeUIntBE(value, at, width);
  });
  return buffer;
}

const text = (value: string) => Buffer.from(value, "latin1");
const ascii = (tag: number, value: string): Entry => ({ tag, type: 2, count: value.length, data: text(value) });
const pointer = (tag: number, at: number): Entry => ({ tag, type: 4, count: 1, data: at });

/** A directory at `at`: its entries, the next-directory pointer, then the values that do not fit in an entry. */
function directory(order: Order, at: number, entries: Entry[], next = 0): Buffer {
  let valueAt = at + 2 + entries.length * 12 + 4;
  const values: Buffer[] = [];
  const table = entries.map(({ tag, type, count, data }) => {
    let field: Buffer;
    if (typeof data === "number") field = numbers(order, 4, [data]);
    else if (data.length <= 4) field = Buffer.concat([data, Buffer.alloc(4 - data.length)]);
    else {
      field = numbers(order, 4, [valueAt]);
      values.push(data);
      valueAt += data.length;
    }
    return Buffer.concat([numbers(order, 2, [tag, type]), numbers(order, 4, [count]), field]);
  });
  return Buffer.concat([numbers(order, 2, [entries.length]), ...table, numbers(order, 4, [next]), ...values]);
}

/** Whole metadata blocks some writers put into IFD0 itself: XMP (700), IPTC (33723) and Photoshop (34377). */
const BLOCK_FIELDS: Entry[] = ([[0x02bc, 1, "<x:xmpmeta>Inventedcity"], [0x83bb, 7, "\x1c\x02\x5a\0\x0dInventedtown"], [0x8649, 7, "8BIM\x04\x04Inventedvillage"]] as const)
  .map(([tag, type, value]) => ({ tag, type, count: value.length, data: text(value) }));
const BLOCK_WORDS = ["Inventedcity", "Inventedtown", "Inventedvillage"];

/** IFD0 (model, orientation, date, Exif and GPS pointers, then a tag after GPS), the Exif and the GPS directory. */
function tiff(order: Order, { thumbnail, blocks = [] }: { thumbnail?: Buffer; blocks?: Entry[] } = {}): Buffer {
  const header = Buffer.concat([text(order), numbers(order, 2, [42]), numbers(order, 4, [8])]);
  const first = (exifAt: number, gpsAt: number, nextAt: number) => directory(order, 8, [
    ascii(0x0110, MODEL),
    { tag: 0x0112, type: 3, count: 1, data: numbers(order, 2, [ORIENTATION]) },
    ascii(0x0132, TAKEN),
    pointer(0x8769, exifAt),
    pointer(0x8825, gpsAt),
    ...blocks,
    ascii(0xc4a5, "after the pointer\0"),
  ], nextAt);
  const exifAt = 8 + first(0, 0, 0).length;
  const exif = directory(order, exifAt, [ascii(0x9003, TAKEN)]);
  const gpsAt = exifAt + exif.length;
  const gps = directory(order, gpsAt, [
    ascii(0x0001, "N\0"),
    { tag: 0x0002, type: 5, count: 3, data: numbers(order, 4, LATITUDE) },
    ascii(0x0003, "E\0"),
    { tag: 0x0004, type: 5, count: 3, data: numbers(order, 4, LONGITUDE) },
  ]);
  const nextAt = thumbnail ? gpsAt + gps.length : 0;
  const parts = [header, first(exifAt, gpsAt, nextAt), exif, gps];
  if (thumbnail) {
    const at = nextAt + 2 + 2 * 12 + 4;
    parts.push(directory(order, nextAt, [pointer(0x0201, at), pointer(0x0202, thumbnail.length)]), thumbnail);
  }
  return Buffer.concat(parts);
}

function assertLocationGone(out: Buffer, order: Order) {
  for (const value of [...LATITUDE, ...LONGITUDE]) {
    assert.ok(!out.includes(numbers(order, 4, [value])), `coordinate ${value.toString(16)} is still in the file`);
  }
}

/** The kept fields, and IFD0 read back as a reader would read it. */
function assertKept(block: Buffer, order: Order) {
  const u16 = (at: number) => (order === "II" ? block.readUInt16LE(at) : block.readUInt16BE(at));
  const u32 = (at: number) => (order === "II" ? block.readUInt32LE(at) : block.readUInt32BE(at));
  const entries = new Map<number, number>();
  for (let index = 0; index < u16(8); index++) entries.set(u16(10 + index * 12), 10 + index * 12);
  assert.deepEqual([...entries.keys()], [0x0110, 0x0112, 0x0132, 0x8769, 0xc4a5], "the GPS pointer is gone, the rest stay");
  assert.equal(u16(entries.get(0x0112)! + 8), ORIENTATION);
  const value = (tag: number) => {
    const at = entries.get(tag)!;
    return block.toString("latin1", u32(at + 8), u32(at + 8) + u32(at + 4));
  };
  assert.equal(value(0x0110), MODEL);
  assert.equal(value(0x0132), TAKEN);
  assert.equal(value(0xc4a5), "after the pointer\0");
}

const segment = (marker: number, payload: Buffer) =>
  Buffer.concat([Buffer.from([0xff, marker]), numbers("MM", 2, [payload.length + 2]), payload]);
const exifSegment = (block: Buffer) => segment(0xe1, Buffer.concat([text("Exif\0\0"), block]));
const XMP = '<x:xmpmeta><rdf:Description exif:GPSLatitude="56,51.0000N" drone:GpsLongitude="+23.0"/></x:xmpmeta>';
const xmpSegment = segment(0xe1, text(`http://ns.adobe.com/xap/1.0/\0${XMP}`));
const extendedXmpSegment = segment(0xe1, text(`http://ns.adobe.com/xmp/extension/\0${"0".repeat(32)}GPSLatitude`));
const profileSegment = segment(0xe2, text("ICC_PROFILE\0\x01\x01invented colour profile"));
const SOI = Buffer.from([0xff, 0xd8]);
const EOI = Buffer.from([0xff, 0xd9]);
/** A scan with a stuffed byte and a restart marker. */
const SCAN = Buffer.concat([segment(0xda, text("scan")), Buffer.from([1, 2, 0xff, 0x00, 3, 0xff, 0xd0, 4, 5])]);

const jpeg = (...beforeScan: Buffer[]) => Buffer.concat([SOI, ...beforeScan, SCAN, EOI]);

function assertNoXmpLocation(out: Buffer) {
  assert.ok(!/gps/i.test(out.toString("latin1")), "XMP still names the location");
}

describe("JPEG", () => {
  for (const order of ["II", "MM"] as const) {
    test(`${order}: GPS and XMP go, orientation, model, date, profile and the picture stay`, () => {
      const input = jpeg(exifSegment(tiff(order)), xmpSegment, extendedXmpSegment, profileSegment);
      const original = Buffer.from(input);
      const out = removePhotoLocation(input);

      assert.deepEqual(input, original, "the input is not touched");
      assert.equal(out.length, input.length);
      assertLocationGone(out, order);
      assertNoXmpLocation(out);
      assertKept(out.subarray(2 + 4 + 6), order);
      assert.ok(out.includes(profileSegment));
      assert.deepEqual(out.subarray(out.indexOf(SCAN)), input.subarray(input.indexOf(SCAN)));
    });
  }

  test("the thumbnail's own EXIF is scrubbed too", () => {
    const input = jpeg(exifSegment(tiff("II", { thumbnail: jpeg(exifSegment(tiff("MM"))) })));
    const out = removePhotoLocation(input);
    assertLocationGone(out, "II");
    assertLocationGone(out, "MM");
  });

  test("appended pictures are scrubbed where they are; an appended video is blanked", () => {
    const primary = jpeg(exifSegment(tiff("II")));
    const second = jpeg(exifSegment(tiff("MM")));
    const video = Buffer.concat([text("\0\0\0\x18ftypmp42 udta +56.8500+023.6000/ "), Buffer.from([0xff, 0xd8, 0xff, 0x12, 0x34])]);
    const out = removePhotoLocation(Buffer.concat([primary, second, video]));

    assert.equal(out.length, primary.length + second.length + video.length);
    assertLocationGone(out, "II");
    assertLocationGone(out, "MM");
    assert.ok(!out.includes("+56.8500"));
    assert.deepEqual(out.subarray(primary.length + second.indexOf(SCAN), primary.length + second.length), second.subarray(second.indexOf(SCAN)));
    assert.ok(out.subarray(primary.length + second.length).every((byte) => byte === 0));
  });

  test("a photo without metadata comes back byte for byte", () => {
    const input = jpeg(profileSegment);
    assert.deepEqual(removePhotoLocation(input), input);
  });
});

describe("IPTC", () => {
  const place = "Inventedville";

  test("the JPEG APP13 block is blanked, also in an appended picture; the picture stays", () => {
    // Record 2, dataset 90 (city).
    const iptc = segment(0xed, text(`Photoshop 3.0\x008BIM\x04\x04\0\0\0\0\0\x12\x1c\x02\x5a\0\x0d${place}\0`));
    const input = Buffer.concat([jpeg(iptc, profileSegment), jpeg(iptc)]);
    const out = removePhotoLocation(input);
    assert.equal(out.length, input.length);
    assert.ok(!out.includes(place));
    assert.ok(out.includes(profileSegment));
    assert.deepEqual(out.subarray(out.indexOf(SCAN)).length, input.subarray(input.indexOf(SCAN)).length);
    assert.ok(out.includes(SCAN));
  });

  test("the PNG copies of the block are left out", () => {
    const chunks = ["iptc", "8bim", "APP13"].map((name) => chunk("tEXt", text(`Raw profile type ${name}\0${place}`)));
    const picture = chunk("IDAT", text("invented picture data"));
    assert.deepEqual(removePhotoLocation(png(...chunks, picture)), png(picture));
  });
});

describe("damaged EXIF is dropped, not trusted", () => {
  /** Where each field sits in the "II" block of tiff(). */
  const good = tiff("II");
  const gpsPointerValue = 8 + 2 + 4 * 12 + 8;
  const gpsAt = good.readUInt32LE(gpsPointerValue);
  const change = (edit: (block: Buffer) => void) => {
    const block = Buffer.from(good);
    edit(block);
    return block;
  };
  const cases: [string, Buffer][] = [
    ["a GPS pointer past the block", change((block) => block.writeUInt32LE(0xfffffff0, gpsPointerValue))],
    ["a GPS value past the block", change((block) => block.writeUInt32LE(0xfffffff0, gpsAt + 2 + 12 + 8))],
    ["a GPS count that overflows", change((block) => block.writeUInt32LE(0xffffffff, gpsAt + 2 + 12 + 4))],
    ["an unknown GPS value type", change((block) => block.writeUInt16LE(99, gpsAt + 2 + 12 + 2))],
    ["too many IFD0 entries", change((block) => block.writeUInt16LE(0xffff, 8))],
    ["an IFD0 offset past the block", change((block) => block.writeUInt32LE(0xfffffff0, 4))],
    ["no byte order", change((block) => block.write("XX", 0))],
    ["a block cut off inside the GPS values", good.subarray(0, good.length - 20)],
  ];
  for (const [name, block] of cases) {
    test(name, () => {
      const input = jpeg(exifSegment(block), profileSegment);
      const out = removePhotoLocation(input);
      assert.equal(out.length, input.length);
      assert.ok(out.subarray(6, 6 + 6 + block.length).every((byte) => byte === 0), "the whole segment is blanked");
      assert.ok(out.includes(profileSegment));
      assert.deepEqual(out.subarray(out.indexOf(SCAN)), input.subarray(input.indexOf(SCAN)));
    });
  }

  test("a segment that claims to be shorter than it is leaves no location behind", () => {
    const short = exifSegment(tiff("II"));
    short.writeUInt16BE(40, 2);
    const out = removePhotoLocation(jpeg(short, profileSegment));
    assertLocationGone(out, "II");
  });

  test("cut-off and random files never throw, never keep the location, and a second run changes nothing", () => {
    const whole = Buffer.concat([jpeg(exifSegment(tiff("II")), xmpSegment), jpeg()]);
    // From 2 bytes on the start says JPEG; shorter is no picture at all.
    for (let length = 2; length <= whole.length; length++) assert.equal(removePhotoLocation(whole.subarray(0, length)).length, length);
    // Cut right after the segment, before any picture data.
    assertLocationGone(removePhotoLocation(jpeg(exifSegment(tiff("II"))).subarray(0, 2 + exifSegment(tiff("II")).length)), "II");

    let seed = 1;
    const random = () => (seed = (Math.imul(seed, 48271) >>> 0) % 0x7fffffff);
    for (let round = 0; round < 3000; round++) {
      const damaged = Buffer.from(jpeg(exifSegment(tiff(round % 2 ? "II" : "MM", { thumbnail: jpeg() })), xmpSegment));
      for (let edit = 0; edit <= round % 8; edit++) damaged[2 + (random() % (damaged.length - 2))] = random() & 0xff;
      // A second run finds nothing: what the clean-up of old photos relies on.
      for (const file of [damaged, png(chunk("eXIf", damaged.subarray(12))), webp(chunk4("EXIF", damaged.subarray(12)))]) {
        const once = removePhotoLocation(file);
        assert.deepEqual(removePhotoLocation(once), once, `round ${round}`);
        assert.equal(inspectPhotoLocation(once).changed, false, `round ${round}`);
      }
    }
  });
});

const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
function chunk(type: string, body: Buffer): Buffer {
  const named = Buffer.concat([text(type), body]);
  return Buffer.concat([numbers("MM", 4, [body.length]), named, numbers("MM", 4, [pngCrc(named)])]);
}
const png = (...chunks: Buffer[]) => Buffer.concat([PNG_SIGNATURE, ...chunks, chunk("IEND", Buffer.alloc(0))]);

describe("PNG", () => {
  const header = chunk("IHDR", text("invented head"));
  const picture = chunk("IDAT", text("invented picture data"));
  const note = chunk("tEXt", text("Comment\0kept"));

  for (const order of ["II", "MM"] as const) {
    test(`${order}: eXIf loses GPS and keeps a right checksum; XMP, raw profiles and every other text chunk are left out`, () => {
      const out = removePhotoLocation(Buffer.concat([
        png(
          header,
          chunk("eXIf", tiff(order)),
          chunk("iTXt", text(`XML:com.adobe.xmp\0\0\0\0\0${XMP}`)),
          chunk("zTXt", text("Raw profile type exif\0\0packed")),
          chunk("tEXt", text("Raw profile type APP1\0\n4578696600")),
          note,
          picture,
        ),
        text("trailing +56.8500"),
      ]));
      assertLocationGone(out, order);
      assertNoXmpLocation(out);
      const block = out.subarray(PNG_SIGNATURE.length + header.length + 8, PNG_SIGNATURE.length + header.length + 8 + tiff(order).length);
      assertKept(block, order);
      assert.deepEqual(out, png(header, chunk("eXIf", Buffer.from(block)), picture), "every text chunk goes, the note too");
    });
  }

  test("a damaged or cut-off metadata chunk is left out; a cut-off picture stays", () => {
    assert.deepEqual(removePhotoLocation(png(header, chunk("eXIf", text("II*\0broken")), picture)), png(header, picture));
    const cutMetadata = Buffer.concat([PNG_SIGNATURE, header, chunk("eXIf", tiff("II")).subarray(0, 60)]);
    assert.deepEqual(removePhotoLocation(cutMetadata), Buffer.concat([PNG_SIGNATURE, header]));
    const cutPicture = Buffer.concat([PNG_SIGNATURE, header, picture.subarray(0, 15)]);
    assert.deepEqual(removePhotoLocation(cutPicture), cutPicture);
  });
});

function chunk4(type: string, body: Buffer): Buffer {
  return Buffer.concat([text(type), numbers("II", 4, [body.length]), body, Buffer.alloc(body.length % 2)]);
}
function webp(...chunks: Buffer[]): Buffer {
  const body = Buffer.concat([text("WEBP"), ...chunks]);
  return Buffer.concat([text("RIFF"), numbers("II", 4, [body.length]), body]);
}

describe("WebP", () => {
  const picture = chunk4("VP8 ", text("invented picture"));

  for (const [order, prefix] of [["II", ""], ["MM", "Exif\0\0"]] as const) {
    test(`${order}: EXIF loses GPS, XMP is blanked, sizes and the picture stay`, () => {
      const input = webp(picture, chunk4("EXIF", Buffer.concat([text(prefix), tiff(order)])), chunk4("XMP ", text(XMP)));
      const out = removePhotoLocation(Buffer.concat([input, text("trailing +56.8500")]));
      assert.equal(out.length, input.length);
      assert.equal(out.readUInt32LE(4), out.length - 8);
      assertLocationGone(out, order);
      assertNoXmpLocation(out);
      assertKept(out.subarray(12 + picture.length + 8 + prefix.length), order);
      assert.deepEqual(out.subarray(12, 12 + picture.length), picture);
    });
  }

  test("damaged EXIF is blanked", () => {
    const out = removePhotoLocation(webp(picture, chunk4("EXIF", tiff("II").subarray(0, 40))));
    assert.ok(out.subarray(12 + picture.length + 8).every((byte) => byte === 0));
  });
});

describe("uploading", () => {
  test("the stored file has no location; another format under a photo's name is refused", async () => {
    const sof = segment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]));
    const photo = jpeg(exifSegment(tiff("II")), sof);
    const [stored] = await storeUploads([new File([new Uint8Array(photo)], "a.jpg", { type: "image/jpeg" })], "players");
    const written = readFileSync(path.join(UPLOADS_ROOT, stored.url.slice("/uploads/".length)));
    assert.equal(written.length, photo.length);
    assertLocationGone(written, "II");

    const gif = text("GIF89a\x01\0\x01\0\0\0\0;");
    await assert.rejects(storeUploads([new File([new Uint8Array(gif)], "a.jpg", { type: "image/jpeg" })], "players"), /Neizdevās nolasīt/);
  });
});

describe("real images", async () => {
  const sharp = await import("sharp").then((module) => module.default, () => null);
  const source = () => sharp!({ create: { width: 16, height: 8, channels: 3, background: { r: 200, g: 30, b: 60 } } });
  const pixels = (file: Buffer) => sharp!(file).raw().toBuffer();

  test("still decode to the same pixels after the location is removed", { skip: !sharp && "sharp is not installed" }, async () => {
    const block = tiff("II");
    const plain = await source().jpeg().toBuffer();
    const plainPng = await source().png().toBuffer();
    const plainWebp = await source().webp().toBuffer();
    const afterHeader = PNG_SIGNATURE.length + 25;
    const files = [
      Buffer.concat([plain.subarray(0, 2), exifSegment(block), xmpSegment, plain.subarray(2), jpeg(exifSegment(block))]),
      Buffer.concat([plainPng.subarray(0, afterHeader), chunk("eXIf", block), plainPng.subarray(afterHeader)]),
      webp(plainWebp.subarray(12), chunk4("EXIF", block)),
    ];
    for (const file of files) {
      const out = removePhotoLocation(file);
      assertLocationGone(out, "II");
      assert.deepEqual(await pixels(out), await pixels(file));
    }
    assert.equal((await sharp!(removePhotoLocation(files[0])).metadata()).orientation, ORIENTATION);
  });
});

describe("every hidden note goes (У62)", () => {
  test("PNG: text chunks of any name, Comment and Location included, are left out", () => {
    const header = chunk("IHDR", text("invented head"));
    const picture = chunk("IDAT", text("invented picture data"));
    const input = png(header, chunk("tEXt", text("Comment\0Inventedville")), chunk("zTXt", text("Location\0\0packed")), chunk("iTXt", text("Place\0\0\0\0\0Inventedtown")), picture);
    const result = inspectPhotoLocation(input);
    assert.deepEqual(result.cleaned, png(header, picture));
    assert.equal(result.changed, true);
    assert.equal(result.gps, false);
  });

  for (const order of ["II", "MM"] as const) {
    test(`${order}: XMP, IPTC and Photoshop fields of the main EXIF directory go with their data; GPS too; the rest stays`, () => {
      const input = jpeg(exifSegment(tiff(order, { blocks: BLOCK_FIELDS })), profileSegment);
      const out = removePhotoLocation(input);
      assert.equal(out.length, input.length);
      for (const word of BLOCK_WORDS) assert.ok(!out.includes(word), `${word} is still in the file`);
      assertLocationGone(out, order);
      assertKept(out.subarray(2 + 4 + 6), order);
      assert.ok(out.includes(profileSegment));
      assert.deepEqual(out.subarray(out.indexOf(SCAN)), input.subarray(input.indexOf(SCAN)));
    });
  }
});

describe("the work per file is bounded by volume, the same on every run", () => {
  /** An eXIf block whose GPS directory has `count` latitude fields over one shared, overlapping stretch of bytes. */
  function overlappingGps(count: number): Buffer {
    const gpsAt = 8 + 2 + 12 + 4;
    const valuesAt = gpsAt + 2 + count * 12 + 4;
    const stretch = 60_000;
    const block = Buffer.alloc(valuesAt + stretch + count, 0xaa);
    block.write("II", 0, "latin1");
    block.writeUInt16LE(42, 2);
    block.writeUInt32LE(8, 4);
    block.writeUInt16LE(1, 8);
    block.writeUInt16LE(0x8825, 10);
    block.writeUInt16LE(4, 12);
    block.writeUInt32LE(1, 14);
    block.writeUInt32LE(gpsAt, 18);
    block.writeUInt32LE(0, 22);
    block.writeUInt16LE(count, gpsAt);
    for (let index = 0; index < count; index++) {
      const entry = gpsAt + 2 + index * 12;
      block.writeUInt16LE(2, entry);
      block.writeUInt16LE(1, entry + 2);
      block.writeUInt32LE(stretch, entry + 4);
      block.writeUInt32LE(valuesAt + index, entry + 8);
    }
    block.writeUInt32LE(0, gpsAt + 2 + count * 12);
    return block;
  }

  /** Cleans `file` twice from scratch and once more on the result: one answer, and nothing left for a second run. */
  function cleanTimed(file: Buffer) {
    const started = performance.now();
    const first = inspectPhotoLocation(file);
    const elapsed = performance.now() - started;
    assert.deepEqual(inspectPhotoLocation(file).cleaned, first.cleaned, "the same result on a repeat");
    const again = inspectPhotoLocation(first.cleaned!);
    assert.deepEqual(again.cleaned, first.cleaned, "a second run changes nothing");
    assert.equal(again.changed, false);
    return { ...first, elapsed };
  }

  test("65 535 overlapping GPS stretches: blanked at once, in well under a second", () => {
    const header = chunk("IHDR", text("invented head"));
    const picture = chunk("IDAT", text("invented picture data"));
    const block = overlappingGps(65_535);
    const result = cleanTimed(png(header, chunk("eXIf", block), picture));
    assert.ok(result.elapsed < 1000, `${result.elapsed} ms`);
    assert.equal(result.gps, true);
    assert.ok(!result.cleaned!.includes(Buffer.alloc(16, 0xaa)), "the stretch is blanked");
  });

  test("10 000 false picture starts after a JPEG: a few are looked at, the rest of the tail is blanked", () => {
    const fake = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10]), text("Inventedtail.00")]);
    const input = Buffer.concat([jpeg(exifSegment(tiff("II"))), ...Array.from({ length: 10_000 }, () => fake)]);
    const result = cleanTimed(input);
    assert.ok(result.elapsed < 1000, `${result.elapsed} ms`);
    assert.equal(result.limited, true);
    assert.equal(result.cleaned!.length, input.length);
    assert.ok(!result.cleaned!.includes("Inventedtail"));
    assertLocationGone(result.cleaned!, "II");
  });

  test("a file without such tricks is not marked as limited", () => {
    assert.equal(inspectPhotoLocation(jpeg(exifSegment(tiff("II")), xmpSegment)).limited, false);
  });
});

describe("what the clean-up of old photos is told", () => {
  test("coordinates in EXIF count as a known place; a GPS directory with only its version does not", () => {
    const withPlace = inspectPhotoLocation(jpeg(exifSegment(tiff("II"))));
    assert.equal(withPlace.format, "jpeg");
    assert.equal(withPlace.changed, true);
    assert.equal(withPlace.gps, true);

    const versionOnly = tiff("II");
    const gpsAt = versionOnly.readUInt32LE(8 + 2 + 4 * 12 + 8);
    versionOnly.writeUInt16LE(1, gpsAt);
    versionOnly.writeUInt16LE(0, gpsAt + 2);
    const result = inspectPhotoLocation(jpeg(exifSegment(versionOnly)));
    assert.equal(result.changed, true);
    assert.equal(result.gps, false);
  });

  test("XMP naming an author, without coordinates, is a block where a place may be, not a known place", () => {
    const result = inspectPhotoLocation(jpeg(segment(0xe1, text("http://ns.adobe.com/xap/1.0/\0<x:xmpmeta dc:creator=\"Invented Author\"/>"))));
    assert.equal(result.changed, true);
    assert.equal(result.gps, false);
  });

  test("a clean photo is unchanged; another format is not read", () => {
    const clean = jpeg(profileSegment);
    assert.deepEqual(inspectPhotoLocation(clean), { format: "jpeg", cleaned: clean, changed: false, gps: false, limited: false });
    const gif = text("GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff!\xf9\x04\0\0\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;");
    assert.deepEqual(inspectPhotoLocation(gif), { format: null, cleaned: null, changed: false, gps: false, limited: false });
    assert.throws(() => removePhotoLocation(gif), /JPEG, PNG vai WebP/);
  });

  test("an upload whose content is not JPEG, PNG or WebP is refused and nothing is written", async () => {
    const gif = text("GIF89a\x01\0\x01\0\x80\0\0\0\0\0\xff\xff\xff!\xf9\x04\0\0\0\0\0,\0\0\0\0\x01\0\x01\0\0\x02\x02D\x01\0;");
    const folder = path.join(UPLOADS_ROOT, "partners");
    const before = existsSync(folder) ? readdirSync(folder).sort() : [];
    await assert.rejects(saveUploadedPhoto(new File([new Uint8Array(gif)], "a.jpg", { type: "image/jpeg" }), "partners"), /JPEG, PNG vai WebP/);
    assert.deepEqual(existsSync(folder) ? readdirSync(folder).sort() : [], before);
  });
});
