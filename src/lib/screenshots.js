// Crop a full-viewport capture down to the widget, then keep it (IndexedDB) and download it.
import { putShot } from './storage.js';
import { writeToHost } from './hostfs.js';

async function blobToDataUrl(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return 'data:image/png;base64,' + btoa(bin);
}

/** rect = { x, y, w, h, vw, vh } in CSS pixels of the viewport (from page-tools reveal()). */
export async function cropToWidget(dataUrl, rect, margin = 12) {
  const bmp = await createImageBitmap(await (await fetch(dataUrl)).blob());
  const scale = bmp.width / rect.vw;                         // device pixel ratio
  const x1 = Math.max(0, rect.x - margin), y1 = Math.max(0, rect.y - margin);
  const x2 = Math.min(rect.vw, rect.x + rect.w + margin), y2 = Math.min(rect.vh, rect.y + rect.h + margin);
  const sx = Math.round(x1 * scale), sy = Math.round(y1 * scale);
  const sw = Math.max(1, Math.round((x2 - x1) * scale)), sh = Math.max(1, Math.round((y2 - y1) * scale));
  const canvas = new OffscreenCanvas(sw, sh);
  canvas.getContext('2d').drawImage(bmp, sx, sy, sw, sh, 0, 0, sw, sh);
  return blobToDataUrl(await canvas.convertToBlob({ type: 'image/png' }));
}

/** Keep the screenshot inside the extension (IndexedDB) for the dashboard. Nothing is downloaded automatically. */
export async function saveShot(runId, name, dataUrl) {
  await putShot(runId, name, dataUrl);
    await writeToHost({ name, sub: 'screenshots', encoding: 'base64', data: dataUrl.split(',')[1] });   // copy into output/screenshots (no-op if the helper isn't installed)
}
