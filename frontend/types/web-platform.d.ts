// Type gaps for APIs that react-native-web and the JS engines provide at runtime
// but that @types/react-native and the TypeScript 5.9 lib do not declare.
export {};

declare module 'react-native' {
  // react-native-web sets these on the Pressable state callback.
  interface PressableStateCallbackType {
    hovered?: boolean;
    focused?: boolean;
  }

  // react-native-web maps this to aria-invalid.
  interface AccessibilityState {
    invalid?: boolean;
  }
}

declare global {
  // Uint8Array base64 and hex helpers (ES2026). The @protontech packages use them.
  interface Uint8Array {
    toBase64(options?: { alphabet?: 'base64' | 'base64url'; omitPadding?: boolean }): string;
    toHex(): string;
  }

  interface Uint8ArrayConstructor {
    fromBase64(
      value: string,
      options?: { alphabet?: 'base64' | 'base64url'; lastChunkHandling?: 'loose' | 'strict' | 'stop-before-partial' },
    ): Uint8Array<ArrayBuffer>;
  }
}
