import { Platform, type TextStyle, type ViewStyle } from 'react-native';

type StickyStyle = ViewStyle & TextStyle;

/**
 * CSS `position: sticky` styles for web only.
 * react-native-web accepts "sticky", but the react-native style types omit it.
 */
export function webSticky(style: StickyStyle): StickyStyle {
  if (Platform.OS !== 'web') {
    return {};
  }
  return { ...style, position: 'sticky' } as unknown as StickyStyle;
}
