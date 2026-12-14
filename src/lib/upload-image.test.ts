import assert from "node:assert/strict";
import { test } from "node:test";

import {
  checkPreparedSize, frameAspect, frameToDisplay, hasTransparentPixel, IMAGE_KINDS, JPEG_QUALITY, MAX_UPLOAD_FILE_BYTES, moveFrame,
  outputFileName, outputSize, outputType, prepareEach, proposedFrame, resizeFrame, sizeChangeText, uploadWindowReducer, type UploadWindowState,
  wholeFrame, zoomFrame,
} from "./upload-image";

const photo = { width: 4000, height: 2667 };

test("the three kinds of place have the plan's longest sides", () => {
  assert.equal(IMAGE_KINDS.wide.maxSide, 2280);
  assert.equal(IMAGE_KINDS.person.maxSide, 1400);
  assert.equal(IMAGE_KINDS.logo.maxSide, 512);
  assert.equal(JPEG_QUALITY, 0.85);
  assert.equal(MAX_UPLOAD_FILE_BYTES, 5 * 1024 * 1024);
});

test("the proposed frame: a centred 4:5 portrait for people, the whole picture elsewhere", () => {
  assert.deepEqual(proposedFrame(photo, "wide"), { x: 0, y: 0, width: 4000, height: 2667 });
  assert.deepEqual(proposedFrame(photo, "logo"), { x: 0, y: 0, width: 4000, height: 2667 });
  const portrait = proposedFrame(photo, "person");
  assert.equal(portrait.height, 2667);
  assert.equal(portrait.width, Math.round(2667 * 4 / 5));
  assert.equal(portrait.x, Math.round((4000 - portrait.width) / 2));
  assert.equal(portrait.y, 0);
  // A tall picture keeps its full width and is cut top and bottom.
  const tall = proposedFrame({ width: 600, height: 1200 }, "person");
  assert.deepEqual(tall, { x: 0, y: 225, width: 600, height: 750 });
});

test("the result is never larger than the kind allows and never enlarged", () => {
  assert.deepEqual(outputSize(wholeFrame(photo), "wide"), { width: 2280, height: 1520 });
  assert.deepEqual(outputSize(proposedFrame(photo, "person"), "person"), { width: 1120, height: 1400 });
  assert.deepEqual(outputSize(wholeFrame(photo), "logo"), { width: 512, height: 341 });
  // The cut-out 600 px player PNGs go through unchanged.
  assert.deepEqual(outputSize(wholeFrame({ width: 600, height: 900 }), "person"), { width: 600, height: 900 });
  assert.deepEqual(outputSize(wholeFrame({ width: 200, height: 100 }), "logo"), { width: 200, height: 100 });
});

test("moving the frame keeps it inside the picture", () => {
  const frame = { x: 1000, y: 0, width: 2000, height: 2500 };
  assert.deepEqual(moveFrame(frame, 300.4, 50.6, photo), { x: 1300, y: 51, width: 2000, height: 2500 });
  assert.deepEqual(moveFrame(frame, -5000, -10, photo), { x: 0, y: 0, width: 2000, height: 2500 });
  assert.deepEqual(moveFrame(frame, 5000, 5000, photo), { x: 2000, y: 167, width: 2000, height: 2500 });
});

test("zooming keeps the frame's proportion, its centre where it can, and the picture's edges", () => {
  const aspect = frameAspect(photo, "person");
  assert.equal(aspect, 4 / 5);
  assert.equal(frameAspect(photo, "wide"), 4000 / 2667);
  const frame = proposedFrame(photo, "person");
  const smaller = zoomFrame(frame, 0.5, photo, aspect);
  assert.ok(Math.abs(smaller.width / smaller.height - aspect) < 0.01);
  assert.equal(smaller.height, Math.round(frame.height * 0.5));
  assert.ok(Math.abs(smaller.x + smaller.width / 2 - (frame.x + frame.width / 2)) <= 1);
  // Growing past the picture stops at the largest frame of the same proportion, still inside.
  const back = zoomFrame(smaller, 10, photo, aspect);
  assert.equal(back.width, frame.width);
  assert.equal(back.height, frame.height);
  assert.ok(back.x >= 0 && back.x + back.width <= photo.width && back.y === 0);
  // A frame never gets smaller than a few pixels.
  const tiny = zoomFrame(frame, 0.0001, photo, aspect);
  assert.ok(tiny.width >= 16 && tiny.height >= 16);
  // The whole picture grows no further.
  assert.deepEqual(zoomFrame(wholeFrame(photo), 2, photo, frameAspect(photo, "wide")), wholeFrame(photo));
});

test("the frame on screen is the frame in pixels times the shown scale", () => {
  assert.deepEqual(frameToDisplay({ x: 1000, y: 500, width: 2000, height: 1000 }, 0.2), { left: 200, top: 100, width: 400, height: 200 });
});

test("transparency is read from the real pixels", () => {
  const opaque = new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 255]);
  const oneSeeThrough = new Uint8ClampedArray([10, 20, 30, 255, 0, 0, 0, 254]);
  assert.equal(hasTransparentPixel(opaque), false);
  assert.equal(hasTransparentPixel(oneSeeThrough), true);
  assert.equal(outputType(true), "image/png");
  assert.equal(outputType(false), "image/jpeg");
});

test("the file name follows the type that is sent", () => {
  assert.equal(outputFileName("Jānis.PNG", "image/jpeg"), "Jānis.jpg");
  assert.equal(outputFileName("logo.webp", "image/png"), "logo.png");
  assert.equal(outputFileName("bez-paplasinajuma", "image/jpeg"), "bez-paplasinajuma.jpg");
  assert.equal(outputFileName("", "image/png"), "foto.png");
});

test("a prepared file over the server's limit is an error, not a send", () => {
  assert.equal(checkPreparedSize(MAX_UPLOAD_FILE_BYTES), null);
  assert.match(checkPreparedSize(MAX_UPLOAD_FILE_BYTES + 1) ?? "", /5 MB/);
});

test("the size line: original to result, in MB or KB", () => {
  assert.equal(sizeChangeText(3.2 * 1024 * 1024, 180 * 1024), "3,2 MB → 180 KB");
  // The result is always in KB (owner's decision), within 1 KB of its bytes.
  assert.equal(sizeChangeText(900 * 1024, 1.5 * 1024 * 1024), "900 KB → 1536 KB");
  assert.equal(sizeChangeText(4 * 1024 * 1024, 1_234_567), "4 MB → 1206 KB");
  assert.ok(Math.abs(1206 * 1024 - 1_234_567) <= 1024);
  assert.equal(sizeChangeText(300, 200), "1 KB → 1 KB");
});

const file = (name: string) => ({ name }) as unknown as File;
const prepared = (name: string) => ({ file: file(name), url: `blob:${name}`, width: 10, height: 10, transparent: false });
const closed: UploadWindowState = { step: "closed", generation: 0 };

test("the window: choose, frame, prepare, use — only the shown file comes out", () => {
  let state = uploadWindowReducer(closed, { type: "choose", file: file("a.jpg") });
  assert.equal(state.step, "opening");
  state = uploadWindowReducer(state, { type: "opened", generation: state.generation, image: photo, kind: "person" });
  assert.equal(state.step, "crop");
  assert.deepEqual(state.step === "crop" && state.frame, proposedFrame(photo, "person"));
  state = uploadWindowReducer(state, { type: "next" });
  assert.equal(state.step, "preparing");
  const shown = prepared("a.jpg");
  state = uploadWindowReducer(state, { type: "prepared", generation: state.generation, result: shown });
  assert.equal(state.step, "result");
  assert.equal(state.step === "result" && state.result, shown);
  // Back to the frame keeps the frame; forward again prepares anew.
  const back = uploadWindowReducer(state, { type: "back" });
  assert.equal(back.step, "crop");
});

test("«Izmantot kā ir» prepares the whole picture", () => {
  let state = uploadWindowReducer(closed, { type: "choose", file: file("a.jpg") });
  state = uploadWindowReducer(state, { type: "opened", generation: state.generation, image: photo, kind: "person" });
  state = uploadWindowReducer(state, { type: "asIs" });
  assert.equal(state.step, "preparing");
  assert.deepEqual(state.step === "preparing" && state.frame, wholeFrame(photo));
});

test("cancel, a failed preparation and a stale result give nothing", () => {
  let state = uploadWindowReducer(closed, { type: "choose", file: file("a.jpg") });
  const first = state.generation;
  assert.equal(uploadWindowReducer(state, { type: "cancel" }).step, "closed");
  // The file cannot be opened: an error, no step with a result.
  const failed = uploadWindowReducer(state, { type: "failed", generation: first, message: "Neizdevās" });
  assert.equal(failed.step, "failed");
  // A new choice while the first is still opening: the first one's answer is ignored.
  state = uploadWindowReducer(state, { type: "choose", file: file("b.jpg") });
  assert.notEqual(state.generation, first);
  const stale = uploadWindowReducer(state, { type: "opened", generation: first, image: photo, kind: "wide" });
  assert.equal(stale, state);
  // Preparing, then cancelled: the late result does not reopen the window.
  state = uploadWindowReducer(state, { type: "opened", generation: state.generation, image: photo, kind: "wide" });
  state = uploadWindowReducer(state, { type: "next" });
  const preparingGeneration = state.generation;
  state = uploadWindowReducer(state, { type: "cancel" });
  assert.equal(uploadWindowReducer(state, { type: "prepared", generation: preparingGeneration, result: prepared("b.jpg") }).step, "closed");
  // Choosing again after cancel opens the window again.
  assert.equal(uploadWindowReducer(state, { type: "choose", file: file("b.jpg") }).step, "opening");
});

test("a failed preparation leaves the frame reachable and nothing to use", () => {
  let state = uploadWindowReducer(closed, { type: "choose", file: file("a.png") });
  state = uploadWindowReducer(state, { type: "opened", generation: state.generation, image: photo, kind: "logo" });
  state = uploadWindowReducer(state, { type: "next" });
  state = uploadWindowReducer(state, { type: "failed", generation: state.generation, message: "Pārlūks nevarēja sagatavot foto." });
  assert.equal(state.step, "failed");
  assert.equal("result" in state, false);
  assert.equal(uploadWindowReducer(state, { type: "back" }).step, "crop");
});

test("photos chosen together are prepared one by one; one that cannot be is named and not handed on", async () => {
  const files = ["a.jpg", "b.jpg", "c.jpg"].map((name) => new File([name], name));
  let running = 0;
  const result = await prepareEach(files, async (file) => {
    running += 1;
    assert.equal(running, 1, "one at a time: large photos together would take too much memory");
    await new Promise((resolve) => setImmediate(resolve));
    running -= 1;
    if (file.name === "b.jpg") throw new Error("Nevar atvērt.");
    return new File(["prepared"], `${file.name}.out`);
  });
  assert.deepEqual(result.prepared.map((item) => [item.original.name, item.file.name]), [["a.jpg", "a.jpg.out"], ["c.jpg", "c.jpg.out"]]);
  assert.deepEqual(result.failed, ["b.jpg: Nevar atvērt."]);
});

const start = { x: 1000, y: 500, width: 2000, height: 1500 };

test("dragging a corner resizes a free frame and leaves the opposite corner where it is", () => {
  assert.deepEqual(resizeFrame(start, "se", 100.4, -200.4, photo, null), { x: 1000, y: 500, width: 2100, height: 1300 });
  assert.deepEqual(resizeFrame(start, "nw", 100, 200, photo, null), { x: 1100, y: 700, width: 1900, height: 1300 });
  assert.deepEqual(resizeFrame(start, "ne", 100, 200, photo, null), { x: 1000, y: 700, width: 2100, height: 1300 });
  assert.deepEqual(resizeFrame(start, "sw", 100, 200, photo, null), { x: 1100, y: 500, width: 1900, height: 1700 });
});

test("a dragged corner stops at the picture's edges and at the smallest size, without flipping", () => {
  assert.deepEqual(resizeFrame(start, "se", 9000, 9000, photo, null), { x: 1000, y: 500, width: 3000, height: 2167 });
  assert.deepEqual(resizeFrame(start, "nw", -9000, -9000, photo, null), { x: 0, y: 0, width: 3000, height: 2000 });
  assert.deepEqual(resizeFrame(start, "se", -9000, -9000, photo, null), { x: 1000, y: 500, width: 16, height: 16 });
  assert.deepEqual(resizeFrame(start, "nw", 9000, 9000, photo, null), { x: 2984, y: 1984, width: 16, height: 16 });
});

test("a person's frame stays 4:5 however a corner is dragged", () => {
  const portrait = { x: 1000, y: 500, width: 800, height: 1000 };
  for (const corner of ["nw", "ne", "sw", "se"] as const) {
    for (const [dx, dy] of [[300, 10], [-200, -700], [9000, 9000], [-9000, -9000], [13, 977]]) {
      const frame = resizeFrame(portrait, corner, dx, dy, photo, 4 / 5);
      assert.ok(Math.abs(frame.width / frame.height - 4 / 5) < 0.03, `${corner} ${dx} ${dy}: ${frame.width}×${frame.height}`);
      assert.ok(frame.width >= 16 && frame.height >= 16);
      assert.ok(frame.x >= 0 && frame.y >= 0 && frame.x + frame.width <= photo.width && frame.y + frame.height <= photo.height);
      assert.equal(corner.includes("w") ? frame.x + frame.width : frame.x, corner.includes("w") ? 1800 : 1000);
      assert.equal(corner.includes("n") ? frame.y + frame.height : frame.y, corner.includes("n") ? 1500 : 500);
    }
  }
  // The pointer's larger move leads, so the corner follows it along either axis.
  assert.equal(resizeFrame(portrait, "se", 400, 0, photo, 4 / 5).width, 1200);
  assert.equal(resizeFrame(portrait, "se", 0, 500, photo, 4 / 5).height, 1500);
  // Inwards along one axis alone shrinks it too.
  assert.equal(resizeFrame(portrait, "se", -400, 0, photo, 4 / 5).width, 400);
  assert.equal(resizeFrame(portrait, "se", 0, -500, photo, 4 / 5).height, 500);
});

test("the window: a resized frame keeps its new proportion for «−/+» and for «Atpakaļ»", () => {
  const open = (kind: "wide" | "person") => {
    const state = uploadWindowReducer(closed, { type: "choose", file: file("a.jpg") });
    return uploadWindowReducer(state, { type: "opened", generation: state.generation, image: photo, kind });
  };
  let state = uploadWindowReducer(open("wide"), { type: "resize", start: wholeFrame(photo), corner: "se", dx: -3000, dy: -167 });
  assert.equal(state.step, "crop");
  assert.deepEqual(state.step === "crop" && state.frame, { x: 0, y: 0, width: 1000, height: 2500 });
  state = uploadWindowReducer(state, { type: "zoom", factor: 0.5 });
  assert.deepEqual(state.step === "crop" && [state.frame.width, state.frame.height], [500, 1250]);
  state = uploadWindowReducer(state, { type: "next" });
  state = uploadWindowReducer(state, { type: "resize", start: wholeFrame(photo), corner: "se", dx: -10, dy: -10 });
  assert.equal(state.step, "preparing", "nothing moves once the frame is being prepared");

  const person = open("person");
  const resized = uploadWindowReducer(person, { type: "resize", start: proposedFrame(photo, "person"), corner: "se", dx: -500, dy: 0 });
  assert.ok(resized.step === "crop" && Math.abs(resized.frame.width / resized.frame.height - 4 / 5) < 0.001);
});

test("after «Izmantot kā ir» and «Atpakaļ», «−» keeps the whole picture's proportion, not the resized frame's", () => {
  let state = uploadWindowReducer(closed, { type: "choose", file: file("a.jpg") });
  state = uploadWindowReducer(state, { type: "opened", generation: state.generation, image: photo, kind: "wide" });
  state = uploadWindowReducer(state, { type: "resize", start: wholeFrame(photo), corner: "se", dx: -3000, dy: -167 });
  state = uploadWindowReducer(state, { type: "asIs" });
  state = uploadWindowReducer(state, { type: "prepared", generation: state.generation, result: prepared("a.jpg") });
  state = uploadWindowReducer(state, { type: "back" });
  state = uploadWindowReducer(state, { type: "zoom", factor: 0.5 });
  assert.deepEqual(state.step === "crop" && [state.frame.width, state.frame.height], [2001, 1334]);
});
