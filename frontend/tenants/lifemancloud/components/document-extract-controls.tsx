import React, { useMemo } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { Button } from '@/components/ui/button';
import { ManagerFeedbackBanner } from '@/components/ui/manager-feedback';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';
import type { DocumentExtraction } from './use-document-extraction';

type DocumentExtractControlsProps = {
  extraction: DocumentExtraction;
  /** True while the host form saves. */
  disabled: boolean;
};

/** Extract From File, Scan Document, limits hint, and result banner. */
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
        secondaryButton: {
          paddingVertical: 10,
          paddingHorizontal: 14,
        },
        secondaryButtonText: {
          fontSize: 15,
        },
        hint: {
          fontSize: 14,
          color: palette.icon,
        },
        scanNotice: {
          fontSize: 14,
          color: palette.text,
          marginBottom: 8,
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
        <Button
          variant="secondary"
          label={extractingFile ? 'Extracting…' : 'Extract From File'}
          onPress={() => void extraction.extractFromFile()}
          disabled={buttonsDisabled}
          loading={extractingFile}
          accessibilityLabel="Extract From File"
          style={styles.secondaryButton}
          labelStyle={styles.secondaryButtonText}
        />
        {extraction.scanAvailable ? (
          <Button
            variant="secondary"
            label={extractingScan ? 'Extracting…' : 'Scan Document'}
            onPress={() => void extraction.scanDocument()}
            disabled={buttonsDisabled}
            loading={extractingScan}
            accessibilityLabel="Scan Document"
            style={styles.secondaryButton}
            labelStyle={styles.secondaryButtonText}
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
      {extraction.scanNotice ? (
        <Text style={styles.scanNotice} testID="extract-scan-notice">
          {extraction.scanNotice}
        </Text>
      ) : null}
    </>
  );
}
