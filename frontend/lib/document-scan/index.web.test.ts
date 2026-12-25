import { describe, expect, it } from 'vitest';

import { captureScan, isScanAvailable } from './index.web';

describe('document-scan on web', () => {
  it('given web, when captureScan is called, then it returns unsupported', async () => {
    await expect(captureScan()).resolves.toEqual({ status: 'unsupported' });
  });

  it('given web, when isScanAvailable is called, then it returns false', () => {
    expect(isScanAvailable()).toBe(false);
  });
});
