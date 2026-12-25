import { describe, expect, it } from 'vitest';

import { deleteCachedFile } from './index.web';

describe('cached-file on web', () => {
  it('given web, when deleteCachedFile is called, then it resolves', async () => {
    await expect(deleteCachedFile('file:///cache/a.pdf')).resolves.toBeUndefined();
  });
});
