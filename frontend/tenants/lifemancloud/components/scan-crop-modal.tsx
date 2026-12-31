import { Image } from 'expo-image';
import { useMemo, useRef, useState } from 'react';
import { Modal, StyleSheet, Text, View, type LayoutChangeEvent } from 'react-native';
import { Gesture, GestureDetector, GestureHandlerRootView } from 'react-native-gesture-handler';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { Button } from '@/components/ui/button';
import type { CropDecision } from '@/lib/document-scan';
import {
  containRect,
  dragFrame,
  FULL_FRAME,
  toCropRegion,
  type CropFrame,
  type CropHandle,
  type Rect,
  type Size,
} from '@/lib/document-scan/crop-geometry';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

import type { CropSession } from './use-document-extraction';

// Keeps the corners away from the system edge gestures.
const MIN_STAGE_HEIGHT = 160;
const STAGE_MARGIN = 24;
const HANDLE_TOUCH_SIZE = 48;
const HANDLE_DOT_SIZE = 20;
const DIM_COLOR = 'rgba(0,0,0,0.55)';
const CORNERS = ['topLeft', 'topRight', 'bottomLeft', 'bottomRight'] as const;

type ScanCropModalProps = {
  session: CropSession | null;
  onDecide: (decision: CropDecision) => void;
};

/**
 * The crop screen of Scan Document. Render it inside the host form, so that it is
 * inside the Modal of the host: iOS can refuse a sibling Modal.
 */
export function ScanCropModal({ session, onDecide }: ScanCropModalProps) {
  if (!session) return null;
  return (
    <Modal
      animationType="none"
      accessibilityViewIsModal
      onRequestClose={() => {
        if (session.pendingAction === null) onDecide({ action: 'cancel' });
      }}
    >
      {/* Android needs a gesture root inside each Modal. */}
      <GestureHandlerRootView style={styles.root}>
        {/* A new photo starts with a full rectangle. The same photo keeps its rectangle. */}
        <CropEditor key={session.photo.uri} session={session} onDecide={onDecide} />
      </GestureHandlerRootView>
    </Modal>
  );
}

type CropEditorProps = {
  session: CropSession;
  onDecide: ScanCropModalProps['onDecide'];
};

function CropEditor({ session, onDecide }: CropEditorProps) {
  const { photo, pageNumber, canAddPage, pendingAction, cameraFailed } = session;
  const waiting = pendingAction !== null;
  const isFirstPage = pageNumber === 1;
  const finishLabel = isFirstPage ? 'Use photo' : 'Finish';
  const palette = useColorPalette();
  const insets = useSafeAreaInsets();
  const [frame, setFrame] = useState<CropFrame>(FULL_FRAME);
  const [stage, setStage] = useState<Size | null>(null);

  const photoRect = useMemo(() => {
    if (!stage) return null;
    const inner = containRect(
      { width: stage.width - 2 * STAGE_MARGIN, height: stage.height - 2 * STAGE_MARGIN },
      photo
    );
    if (inner.width <= 0 || inner.height <= 0) return null;
    return { ...inner, left: inner.left + STAGE_MARGIN, top: inner.top + STAGE_MARGIN };
  }, [stage, photo]);

  const measureStage = (event: LayoutChangeEvent) => {
    const { width, height } = event.nativeEvent.layout;
    setStage({ width, height });
  };

  return (
    <View
      style={[
        styles.root,
        {
          backgroundColor: palette.background,
          paddingTop: insets.top,
          paddingBottom: insets.bottom,
          paddingLeft: insets.left,
          paddingRight: insets.right,
        },
      ]}
    >
      <Text style={[styles.pageNumber, { color: palette.text }]}>Page {pageNumber}</Text>
      <View style={styles.stage} onLayout={measureStage} testID="scan-crop-stage">
        {photoRect ? (
          <>
            <Image
              source={{ uri: photo.uri }}
              // The default is a disk cache. It would keep a copy that the scan cleanup misses.
              cachePolicy="none"
              style={[styles.absolute, photoRect]}
              accessibilityLabel="Photo of the document"
              testID="scan-crop-image"
            />
            <CropOverlay
              photoRect={photoRect}
              frame={frame}
              onChange={setFrame}
              color={palette.tint}
            />
          </>
        ) : null}
      </View>
      <Text style={[styles.instruction, { color: palette.text }]}>
        Drag the corners to crop. Press Full photo to undo the crop.
      </Text>
      {cameraFailed ? (
        <Text
          accessibilityRole="alert"
          style={[styles.instruction, { color: palette.danger }]}
        >
          The camera did not open. Try again.
        </Text>
      ) : null}
      <View style={styles.actions}>
        <Button
          label={finishLabel}
          loading={pendingAction === 'use'}
          disabled={waiting}
          onPress={() => onDecide({ action: 'use', region: toCropRegion(frame, photo) })}
          style={styles.action}
        />
        {canAddPage ? (
          <Button
            variant="secondary"
            label="Add page"
            disabled={waiting}
            onPress={() => onDecide({ action: 'addPage', region: toCropRegion(frame, photo) })}
            style={styles.action}
          />
        ) : null}
        <Button
          variant="secondary"
          label="Full photo"
          disabled={waiting}
          onPress={() => setFrame(FULL_FRAME)}
          style={styles.action}
        />
        <Button
          variant="secondary"
          label="Retake"
          disabled={waiting}
          onPress={() => onDecide({ action: 'retake' })}
          style={styles.action}
        />
        <Button
          variant="outline"
          label={isFirstPage ? 'Cancel' : 'Cancel scan'}
          disabled={waiting}
          onPress={() => onDecide({ action: 'cancel' })}
          style={styles.action}
        />
      </View>
    </View>
  );
}

type CropOverlayProps = {
  photoRect: Rect;
  frame: CropFrame;
  onChange: (frame: CropFrame) => void;
  color: string;
};

/** The dim areas, the frame, and the drag handles. Screen readers use the buttons. */
function CropOverlay({ photoRect, frame, onChange, color }: CropOverlayProps) {
  const startFrame = useRef(frame);
  const left = photoRect.left + frame.left * photoRect.width;
  const top = photoRect.top + frame.top * photoRect.height;
  const width = (frame.right - frame.left) * photoRect.width;
  const height = (frame.bottom - frame.top) * photoRect.height;
  const right = left + width;
  const bottom = top + height;

  const pan = (handle: CropHandle) =>
    Gesture.Pan()
      .runOnJS(true)
      .onStart(() => {
        startFrame.current = frame;
      })
      .onUpdate(({ translationX, translationY }) => {
        const translation = { x: translationX, y: translationY };
        onChange(dragFrame(startFrame.current, handle, translation, photoRect));
      });

  const photoRight = photoRect.left + photoRect.width;
  const photoBottom = photoRect.top + photoRect.height;
  const dimAreas: Rect[] = [
    { left: photoRect.left, top: photoRect.top, width: photoRect.width, height: top - photoRect.top },
    { left: photoRect.left, top: bottom, width: photoRect.width, height: photoBottom - bottom },
    { left: photoRect.left, top, width: left - photoRect.left, height },
    { left: right, top, width: photoRight - right, height },
  ];

  return (
    <View
      style={StyleSheet.absoluteFill}
      pointerEvents="box-none"
      accessibilityElementsHidden
      importantForAccessibility="no-hide-descendants"
    >
      {dimAreas.map((area, index) => (
        <View key={index} pointerEvents="none" style={[styles.dim, area]} />
      ))}
      <GestureDetector gesture={pan('move')}>
        <View
          collapsable={false}
          testID="scan-crop-move"
          style={[styles.frame, { left, top, width, height, borderColor: color }]}
        />
      </GestureDetector>
      {CORNERS.map((corner) => (
        <GestureDetector key={corner} gesture={pan(corner)}>
          <View
            collapsable={false}
            testID={`scan-crop-${corner}`}
            style={[
              styles.handle,
              {
                left: (corner.endsWith('Left') ? left : right) - HANDLE_TOUCH_SIZE / 2,
                top: (corner.startsWith('top') ? top : bottom) - HANDLE_TOUCH_SIZE / 2,
              },
            ]}
          >
            <View style={[styles.handleDot, { backgroundColor: color }]} />
          </View>
        </GestureDetector>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  stage: { flex: 1, minHeight: MIN_STAGE_HEIGHT },
  absolute: { position: 'absolute' },
  dim: { position: 'absolute', backgroundColor: DIM_COLOR },
  frame: { position: 'absolute', borderWidth: 2 },
  handle: {
    position: 'absolute',
    width: HANDLE_TOUCH_SIZE,
    height: HANDLE_TOUCH_SIZE,
    alignItems: 'center',
    justifyContent: 'center',
  },
  handleDot: {
    width: HANDLE_DOT_SIZE,
    height: HANDLE_DOT_SIZE,
    borderRadius: HANDLE_DOT_SIZE / 2,
  },
  pageNumber: { textAlign: 'center', paddingTop: 12, fontSize: 16, fontWeight: '600' },
  instruction: { textAlign: 'center', paddingHorizontal: 16, paddingBottom: 12, fontSize: 14 },
  actions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    paddingHorizontal: 16,
    paddingBottom: 12,
  },
  action: { flexGrow: 1, flexBasis: '45%' },
});
