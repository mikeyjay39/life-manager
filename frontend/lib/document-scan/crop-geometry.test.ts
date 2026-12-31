import { describe, expect, it } from 'vitest';

import {
  containRect,
  dragFrame,
  FULL_FRAME,
  MIN_CROP_SIDE_POINTS,
  toCropRegion,
  type CropHandle,
} from './crop-geometry';

const displayed = { width: 320, height: 640 };

describe('containRect', () => {
  it('given a wide photo in a tall container, then the margins are above and below', () => {
    expect(containRect({ width: 300, height: 600 }, { width: 4000, height: 2000 })).toEqual({
      left: 0,
      top: 225,
      width: 300,
      height: 150,
    });
  });

  it('given a tall photo in a wide container, then the margins are left and right', () => {
    expect(containRect({ width: 600, height: 300 }, { width: 2000, height: 4000 })).toEqual({
      left: 225,
      top: 0,
      width: 150,
      height: 300,
    });
  });

  it('given a container with no size, then the rectangle is empty', () => {
    expect(containRect({ width: 0, height: 0 }, { width: 2000, height: 4000 })).toEqual({
      left: 0,
      top: 0,
      width: 0,
      height: 0,
    });
  });
});

describe('dragFrame', () => {
  const start = { left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 };

  it.each<[CropHandle, object]>([
    ['topLeft', { left: 0.35, top: 0.3, right: 0.75, bottom: 0.75 }],
    ['topRight', { left: 0.25, top: 0.3, right: 0.85, bottom: 0.75 }],
    ['bottomLeft', { left: 0.35, top: 0.25, right: 0.75, bottom: 0.8 }],
    ['bottomRight', { left: 0.25, top: 0.25, right: 0.85, bottom: 0.8 }],
    ['move', { left: 0.35, top: 0.3, right: 0.85, bottom: 0.8 }],
  ])('given a drag of %s, then only its edges move', (handle, expected) => {
    const frame = dragFrame(start, handle, { x: 32, y: 32 }, displayed);

    expect(frame.left).toBeCloseTo((expected as typeof start).left);
    expect(frame.top).toBeCloseTo((expected as typeof start).top);
    expect(frame.right).toBeCloseTo((expected as typeof start).right);
    expect(frame.bottom).toBeCloseTo((expected as typeof start).bottom);
  });

  it.each<[CropHandle, number, number]>([
    ['topLeft', -9999, -9999],
    ['topRight', 9999, -9999],
    ['bottomLeft', -9999, 9999],
    ['bottomRight', 9999, 9999],
  ])('given %s dragged far outside, then the frame stays in the photo', (handle, x, y) => {
    expect(dragFrame(FULL_FRAME, handle, { x, y }, displayed)).toEqual(FULL_FRAME);
  });

  it('given a move far outside, then the frame keeps its size at the edge', () => {
    expect(dragFrame(start, 'move', { x: 9999, y: -9999 }, displayed)).toEqual({
      left: 0.5,
      top: 0,
      right: 1,
      bottom: 0.5,
    });
  });

  it.each<[CropHandle, number, number]>([
    ['topLeft', 9999, 9999],
    ['topRight', -9999, 9999],
    ['bottomLeft', 9999, -9999],
    ['bottomRight', -9999, -9999],
  ])('given %s dragged across the frame, then the minimum size stays', (handle, x, y) => {
    const frame = dragFrame(FULL_FRAME, handle, { x, y }, displayed);

    expect((frame.right - frame.left) * displayed.width).toBeCloseTo(MIN_CROP_SIDE_POINTS);
    expect((frame.bottom - frame.top) * displayed.height).toBeCloseTo(MIN_CROP_SIDE_POINTS);
  });

  it('given a shown side smaller than the minimum, then that side stays full', () => {
    const frame = dragFrame(FULL_FRAME, 'bottomRight', { x: -999, y: -999 }, {
      width: 320,
      height: 40,
    });

    expect(frame.bottom - frame.top).toBe(1);
  });

  it('given a photo that is not measured, then the frame does not change', () => {
    expect(dragFrame(start, 'move', { x: 5, y: 5 }, { width: 0, height: 0 })).toEqual(start);
  });
});

describe('toCropRegion', () => {
  it('given the full frame, then there is no region', () => {
    expect(toCropRegion(FULL_FRAME, { width: 3024, height: 4032 })).toBeNull();
  });

  it('given a frame that rounds to the full photo, then there is no region', () => {
    const frame = { left: 0.00001, top: 0, right: 0.99999, bottom: 1 };

    expect(toCropRegion(frame, { width: 3024, height: 4032 })).toBeNull();
  });

  it.each([
    [{ width: 4032, height: 3024 }, { originX: 1008, originY: 756, width: 2016, height: 1512 }],
    [{ width: 3024, height: 4032 }, { originX: 756, originY: 1008, width: 1512, height: 2016 }],
  ])('given a %o photo, then the region is in photo pixels', (photo, region) => {
    expect(toCropRegion({ left: 0.25, top: 0.25, right: 0.75, bottom: 0.75 }, photo)).toEqual(
      region
    );
  });

  it('given fractional edges, then the region has whole pixels inside the photo', () => {
    const region = toCropRegion(
      { left: 1 / 3, top: 2 / 3, right: 1, bottom: 1 },
      { width: 101, height: 101 }
    );

    expect(region).toEqual({ originX: 34, originY: 67, width: 67, height: 34 });
  });

  it('given a frame thinner than a pixel at the far edge, then the region is 1 pixel', () => {
    const region = toCropRegion(
      { left: 0.999, top: 0.999, right: 1, bottom: 1 },
      { width: 10, height: 10 }
    );

    expect(region).toEqual({ originX: 9, originY: 9, width: 1, height: 1 });
  });
});
