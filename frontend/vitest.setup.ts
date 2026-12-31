import { vi } from 'vitest';

vi.mock('expo-image', () => ({
  Image: 'Image',
}));

vi.mock('expo-blur', () => {
  const React = require('react');
  const { View } = require('react-native');
  return {
    BlurView: ({ children, ...props }: { children?: React.ReactNode }) =>
      React.createElement(View, props, children),
  };
});

/** Avoid expo-modules-core EventEmitter when tests import DocumentCreateForm. */
vi.mock('expo-document-picker', () => ({
  getDocumentAsync: vi.fn().mockResolvedValue({ canceled: true, assets: [] }),
}));

/** Avoid expo-modules-core when tests import @/lib/document-scan. */
vi.mock('expo-image-picker', () => ({
  requestCameraPermissionsAsync: vi.fn().mockResolvedValue({ granted: false }),
  launchCameraAsync: vi.fn().mockResolvedValue({ canceled: true, assets: null }),
}));
/** Avoid expo-modules-core when tests import @/lib/document-scan. */
vi.mock('expo-image-manipulator', () => ({
  ImageManipulator: { manipulate: vi.fn() },
  SaveFormat: { JPEG: 'jpeg' },
}));
vi.mock('expo-file-system', () => ({
  File: vi.fn().mockImplementation(function () {
    return { exists: false, size: 0, delete: vi.fn() };
  }),
  Paths: { cache: { uri: 'file:///cache/' } },
}));
