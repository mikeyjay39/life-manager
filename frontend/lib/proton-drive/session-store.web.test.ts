import AsyncStorage from '@react-native-async-storage/async-storage';
import { beforeEach, describe, expect, it, vi } from 'vitest';

import { LEGACY_PROTON_SESSION_STORAGE_KEY, PROTON_SESSION_STORAGE_KEY } from './constants';
import { clearPersistedTokens, loadPersistedTokens } from './session-store.web';

vi.mock('@react-native-async-storage/async-storage', () => ({
  default: { getItem: vi.fn(), setItem: vi.fn(), removeItem: vi.fn() },
}));

const tokens = { uid: 'uid', accessToken: 'access', refreshToken: 'refresh', email: 'a@b.test' };
const store = new Map<string, string>();

beforeEach(() => {
  store.clear();
  vi.mocked(AsyncStorage.getItem).mockImplementation(async (key) => store.get(key) ?? null);
  vi.mocked(AsyncStorage.removeItem).mockImplementation(async (key) => {
    store.delete(key);
  });
});

describe('loadPersistedTokens', () => {
  it('given tokens under the legacy key then returns null and removes them', async () => {
    store.set(LEGACY_PROTON_SESSION_STORAGE_KEY, JSON.stringify(tokens));

    await expect(loadPersistedTokens()).resolves.toBeNull();

    expect(store.has(LEGACY_PROTON_SESSION_STORAGE_KEY)).toBe(false);
  });

  it('given the legacy removal fails then warns and still loads the current tokens', async () => {
    store.set(PROTON_SESSION_STORAGE_KEY, JSON.stringify(tokens));
    const removalError = new Error('storage is locked');
    vi.mocked(AsyncStorage.removeItem).mockRejectedValue(removalError);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});

    await expect(loadPersistedTokens()).resolves.toEqual(tokens);

    expect(warn).toHaveBeenCalledWith(expect.any(String), removalError);
    warn.mockRestore();
  });
});

describe('clearPersistedTokens', () => {
  it('given tokens under both keys then removes both', async () => {
    store.set(PROTON_SESSION_STORAGE_KEY, JSON.stringify(tokens));
    store.set(LEGACY_PROTON_SESSION_STORAGE_KEY, JSON.stringify(tokens));

    await clearPersistedTokens();

    expect(store.size).toBe(0);
  });
});
