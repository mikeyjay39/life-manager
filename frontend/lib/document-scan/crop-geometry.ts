import type { CropRegion } from './types';

export type Size = { width: number; height: number };
export type Rect = Size & { left: number; top: number };

/** Edges as fractions (0 to 1) of the photo, so a layout change keeps the frame. */
export type CropFrame = { left: number; top: number; right: number; bottom: number };

export type CropHandle = 'move' | 'topLeft' | 'topRight' | 'bottomLeft' | 'bottomRight';

export const FULL_FRAME: CropFrame = { left: 0, top: 0, right: 1, bottom: 1 };

export const MIN_CROP_SIDE_POINTS = 64;

const clamp = (value: number, min: number, max: number) => Math.max(min, Math.min(value, max));

/** The rectangle of the photo inside the container, without the letterbox margins. */
export function containRect(container: Size, photo: Size): Rect {
  const scale = Math.min(container.width / photo.width, container.height / photo.height);
  const width = photo.width * scale;
  const height = photo.height * scale;
  return {
    left: (container.width - width) / 2,
    top: (container.height - height) / 2,
    width,
    height,
  };
}

function moveFrame(start: CropFrame, dx: number, dy: number): CropFrame {
  const x = clamp(dx, -start.left, 1 - start.right);
  const y = clamp(dy, -start.top, 1 - start.bottom);
  return {
    left: start.left + x,
    top: start.top + y,
    right: start.right + x,
    bottom: start.bottom + y,
  };
}

/** The frame after a drag of `translation` points from `start`. */
export function dragFrame(
  start: CropFrame,
  handle: CropHandle,
  translation: { x: number; y: number },
  displayed: Size
): CropFrame {
  if (displayed.width <= 0 || displayed.height <= 0) return start;
  const dx = translation.x / displayed.width;
  const dy = translation.y / displayed.height;
  if (handle === 'move') return moveFrame(start, dx, dy);

  // A shown side can be smaller than the minimum. Then the full side is the minimum.
  const minWidth = Math.min(MIN_CROP_SIDE_POINTS / displayed.width, 1);
  const minHeight = Math.min(MIN_CROP_SIDE_POINTS / displayed.height, 1);
  const frame = { ...start };
  if (handle === 'topLeft' || handle === 'bottomLeft') {
    frame.left = clamp(start.left + dx, 0, start.right - minWidth);
  } else {
    frame.right = clamp(start.right + dx, Math.min(start.left + minWidth, 1), 1);
  }
  if (handle === 'topLeft' || handle === 'topRight') {
    frame.top = clamp(start.top + dy, 0, start.bottom - minHeight);
  } else {
    frame.bottom = clamp(start.bottom + dy, Math.min(start.top + minHeight, 1), 1);
  }
  return frame;
}

function toPixelSpan(start: number, end: number, length: number) {
  const origin = clamp(Math.round(start * length), 0, length - 1);
  const last = clamp(Math.round(end * length), origin + 1, length);
  return { origin, size: last - origin };
}

/** The frame in whole photo pixels. Returns null when it is the full photo. */
export function toCropRegion(frame: CropFrame, photo: Size): CropRegion | null {
  const x = toPixelSpan(frame.left, frame.right, photo.width);
  const y = toPixelSpan(frame.top, frame.bottom, photo.height);
  if (x.size === photo.width && y.size === photo.height) return null;
  return { originX: x.origin, originY: y.origin, width: x.size, height: y.size };
}
