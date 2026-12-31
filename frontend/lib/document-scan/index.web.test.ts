import { describe, expect, it, vi } from 'vitest';

import { captureScan, isScanAvailable } from './index.web';

describe('document-scan on web', () => {
  it('given web, when captureScan is called, then it returns unsupported', async () => {
    const cropPage = vi.fn();
    await expect(captureScan({ cropPage, maxPages: 5, maxFileBytes: null })).resolves.toEqual({ status: 'unsupported' });
    expect(cropPage).not.toHaveBeenCalled();
  });

  it('given web, when isScanAvailable is called, then it returns false', () => {
    expect(isScanAvailable()).toBe(false);
  });
});
