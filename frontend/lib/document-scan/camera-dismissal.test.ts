import { Platform } from 'react-native';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { waitForCameraToClose } from './camera-dismissal';

const originalOS = Platform.OS;
const setOS = (os: string) =>
  Object.defineProperty(Platform, 'OS', { get: () => os, configurable: true });

afterEach(() => {
  setOS(originalOS);
  vi.useRealTimers();
});

describe('waitForCameraToClose', () => {
  it('given iOS, then it waits 700 ms', async () => {
    setOS('ios');
    vi.useFakeTimers();
    const done = vi.fn();

    void waitForCameraToClose().then(done);
    await vi.advanceTimersByTimeAsync(699);
    expect(done).not.toHaveBeenCalled();
    await vi.advanceTimersByTimeAsync(1);

    expect(done).toHaveBeenCalled();
  });

  it('given Android, then it returns at once', async () => {
    setOS('android');
    vi.useFakeTimers();

    await expect(waitForCameraToClose()).resolves.toBeUndefined();
    expect(vi.getTimerCount()).toBe(0);
  });
});
