"use client";

import { QUIET_BUTTON } from "@/components/admin/admin-dialog";
import { useImageUploadWindow } from "@/components/admin/image-upload";
import type { ImageKind } from "@/lib/upload-image";

// The upload window with pictures drawn here: a 4000 × 2667 photo with a background (as a person's photo and as a wide
// one), and a logo with a see-through one. «Lietot foto» only closes the window; nothing is saved.

const SAMPLE_PHOTO = { width: 4000, height: 2667 };
const SAMPLE_LOGO = { width: 1200, height: 1200 };

function drawSample(transparent: boolean): Promise<File> {
  const size = transparent ? SAMPLE_LOGO : SAMPLE_PHOTO;
  const canvas = document.createElement("canvas");
  canvas.width = size.width;
  canvas.height = size.height;
  const context = canvas.getContext("2d")!;
  if (!transparent) {
    const sky = context.createLinearGradient(0, 0, size.width, size.height);
    sky.addColorStop(0, "#4b5563");
    sky.addColorStop(1, "#1f2937");
    context.fillStyle = sky;
    context.fillRect(0, 0, size.width, size.height);
  }
  // A figure in the middle: a head and shoulders, or a round badge.
  context.fillStyle = transparent ? "#fbb040" : "#9ca3af";
  context.beginPath();
  context.arc(size.width / 2, size.height * (transparent ? 0.5 : 0.35), size.height * (transparent ? 0.42 : 0.16), 0, Math.PI * 2);
  context.fill();
  if (!transparent) {
    context.beginPath();
    context.ellipse(size.width / 2, size.height, size.height * 0.34, size.height * 0.42, 0, Math.PI, 0);
    context.fill();
  }
  return new Promise((resolve, reject) => canvas.toBlob((blob) => (blob
    ? resolve(new File([blob], transparent ? "paraugs-logo.png" : "paraugs-foto.png", { type: "image/png" }))
    : reject(new Error("no sample"))), "image/png"));
}

function SampleButton({ kind, transparent, label }: { kind: ImageKind; transparent: boolean; label: string }) {
  const upload = useImageUploadWindow({ kind, onUse: () => {} });
  return (
    <>
      <button type="button" data-guide-open={`upload-${kind}`} onClick={() => void drawSample(transparent).then(upload.open)} className={QUIET_BUTTON}>{label}</button>
      {upload.window}
    </>
  );
}

export function UploadWindowSamples() {
  return (
    <>
      <SampleButton kind="person" transparent={false} label="Augšupielādes logs: spēlētāja foto" />
      <SampleButton kind="wide" transparent={false} label="Augšupielādes logs: plats foto" />
      <SampleButton kind="logo" transparent label="Augšupielādes logs: logo ar caurspīdīgu fonu" />
    </>
  );
}
