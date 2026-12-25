import { act, renderHook } from '@testing-library/react-native';
import type { DocumentPickerAsset } from 'expo-document-picker';

import { deleteCachedFile } from '@/lib/cached-file';
import { usePickedFile } from './use-picked-file';

vi.mock('@/lib/cached-file', () => ({
  deleteCachedFile: vi.fn().mockResolvedValue(undefined),
}));

const mockDeleteCachedFile = vi.mocked(deleteCachedFile);

const assetA = { uri: 'file:///cache/a.pdf', name: 'a.pdf' } as DocumentPickerAsset;
const assetB = { uri: 'file:///cache/b.pdf', name: 'b.pdf' } as DocumentPickerAsset;

describe('usePickedFile', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('given file A, when file B replaces it, then it deletes A only', () => {
    const { result } = renderHook(() => usePickedFile());
    act(() => result.current[1](assetA));
    act(() => result.current[1](assetB));
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetA.uri);
    expect(result.current[0]).toBe(assetB);
  });

  it('given file A, when the same uri returns again, then it deletes nothing', () => {
    const { result } = renderHook(() => usePickedFile());
    act(() => result.current[1](assetA));
    act(() => result.current[1]({ ...assetA }));
    expect(mockDeleteCachedFile).not.toHaveBeenCalled();
  });

  it('given file A, when the file is cleared, then it deletes A', () => {
    const { result } = renderHook(() => usePickedFile());
    act(() => result.current[1](assetA));
    act(() => result.current[1](null));
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetA.uri);
    expect(result.current[0]).toBeNull();
  });

  it('given no file, when the file is cleared, then it deletes nothing', () => {
    const { result } = renderHook(() => usePickedFile());
    act(() => result.current[1](null));
    expect(mockDeleteCachedFile).not.toHaveBeenCalled();
  });

  it('given file A, when the host unmounts, then it deletes A', () => {
    const { result, unmount } = renderHook(() => usePickedFile());
    act(() => result.current[1](assetA));
    unmount();
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetA.uri);
  });

  it('given the host unmounted, when the picker returns a file, then it deletes that file', () => {
    const { result, unmount } = renderHook(() => usePickedFile());
    const setPickedFile = result.current[1];
    unmount();
    act(() => setPickedFile(assetA));
    expect(mockDeleteCachedFile).toHaveBeenCalledTimes(1);
    expect(mockDeleteCachedFile).toHaveBeenCalledWith(assetA.uri);
  });

  it('given no file, when the host unmounts, then it deletes nothing', () => {
    const { unmount } = renderHook(() => usePickedFile());
    unmount();
    expect(mockDeleteCachedFile).not.toHaveBeenCalled();
  });

  it('given a rerender, when the setter is read again, then it keeps the same identity', () => {
    const { result, rerender } = renderHook(() => usePickedFile());
    const first = result.current[1];
    rerender({});
    expect(result.current[1]).toBe(first);
  });
});
