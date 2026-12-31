import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { IconButton } from '@/components/ui/icon-button';
import { ManagerFeedbackBanner } from '@/components/ui/manager-feedback';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';
import { ScanCropModal } from './scan-crop-modal';
import type { DocumentExtraction } from './use-document-extraction';

type DocumentExtractControlsProps = {
  extraction: DocumentExtraction;
  /** True while the host form saves. */
  disabled: boolean;
};

/** Extract From File, Scan Document, limits hint, result banner, and crop screen. */
export function DocumentExtractControls({ extraction, disabled }: DocumentExtractControlsProps) {
  const palette = useColorPalette();
  const styles = useMemo(
    () =>
      StyleSheet.create({
        extractRow: {
          flexDirection: 'row',
          alignItems: 'center',
          flexWrap: 'wrap',
          gap: 8,
        },
        extractFeedback: {
          marginBottom: 8,
        },
        hint: {
          fontSize: 14,
          color: palette.icon,
        },
      }),
    [palette]
  );
  const buttonsDisabled = disabled || extraction.busy || extraction.noExtractionsLeft;
  const { feedback, activeSource } = extraction;
  const extractingFile = activeSource === 'file';
  const extractingScan = activeSource === 'scan';

  return (
    <>
      <View style={styles.extractRow}>
        <IconButton
          icon="paperclip"
          label="Extract From File"
          onPress={() => void extraction.extractFromFile()}
          disabled={buttonsDisabled}
          loading={extractingFile}
        />
        {extraction.scanAvailable ? (
          <IconButton
            icon="camera.fill"
            label="Scan Document"
            onPress={() => void extraction.scanDocument()}
            disabled={buttonsDisabled}
            loading={extractingScan}
          />
        ) : null}
        {extraction.limitsHint ? <Text style={styles.hint}>{extraction.limitsHint}</Text> : null}
      </View>
      {feedback ? (
        <View style={styles.extractFeedback}>
          <ManagerFeedbackBanner
            tone={feedback.tone}
            message={feedback.message}
            onDismiss={extraction.dismissFeedback}
            testID={`extract-feedback-${feedback.tone}`}
          />
        </View>
      ) : null}
      <ScanCropModal session={extraction.cropSession} onDecide={extraction.decideCrop} />
    </>
  );
}
