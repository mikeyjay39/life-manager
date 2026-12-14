import { describe, expect, it, vi } from 'vitest';
import * as SecureStore from 'expo-secure-store';

import { setStoredToken } from './storage';

vi.mock('react-native', () => ({ Platform: { OS: 'android' } }));
vi.mock('expo-secure-store', () => ({ setItemAsync: vi.fn() }));
vi.mock('@react-native-async-storage/async-storage', () => ({ default: {} }));

/** SecureStore rejects a key with any other character. */
const SECURE_STORE_KEY = /^[\w.-]+$/;

describe('setStoredToken on a native device', () => {
  it.each(['life-manager', 'test-tenant'])('uses a valid SecureStore key for %s', async (tenantId) => {
    await setStoredToken(tenantId, 'jwt');

    expect(SecureStore.setItemAsync).toHaveBeenLastCalledWith(
      expect.stringMatching(SECURE_STORE_KEY),
      'jwt'
    );
  });
});
