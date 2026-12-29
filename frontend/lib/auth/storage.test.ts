import { describe, expect, it, vi } from 'vitest';
import * as SecureStore from 'expo-secure-store';

import { getStoredToken, setStoredToken } from './storage';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-secure-store', () => ({ getItemAsync: vi.fn(), setItemAsync: vi.fn() }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

/** SecureStore rejects a key with any other character. */
const SECURE_STORE_KEY = /^[\w.-]+$/;

describe('setStoredToken on a native device', () => {
  it.each(['lifemancloud', 'test-tenant'])('uses a valid SecureStore key for %s', async (tenantId) => {
    await setStoredToken(tenantId, 'jwt');

    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(
      expect.stringMatching(SECURE_STORE_KEY),
      'jwt'
    );
  });
});

describe('getStoredToken on a native device', () => {
  it('given a token under another tenant id when reading for lifemancloud then returns null', async () => {
    const store = new Map([['auth_token.old-tenant', 'jwt']]);
    vi.mocked(SecureStore.getItemAsync).mockImplementation(async (key) => store.get(key) ?? null);

    await expect(getStoredToken('lifemancloud')).resolves.toBeNull();
  });
});
