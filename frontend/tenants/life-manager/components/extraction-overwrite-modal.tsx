import { useEffect, useMemo, useState } from 'react';
import { Modal, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { useWebEscapeClose } from '@/hooks/use-web-escape-close';
import { DISPLAY_EMPTY, formatDisplayDate } from '@/lib/format/display';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

import {
  parseTags,
  type ExtractionOverwrite,
  type ExtractionOverwriteField,
} from './document-create-form-utils';

const CONTENT_MAX_HEIGHT = 120;

export type ExtractionOverwriteModalProps = {
  visible: boolean;
  overwrites: ExtractionOverwrite[];
  onConfirm: (selected: ExtractionOverwrite[]) => void;
  onCancel: () => void;
};

function allFields(overwrites: ExtractionOverwrite[]): Set<ExtractionOverwriteField> {
  return new Set(overwrites.map((overwrite) => overwrite.field));
}

export function ExtractionOverwriteModal({
  visible,
  overwrites,
  onConfirm,
  onCancel,
}: ExtractionOverwriteModalProps) {
  const palette = useColorPalette();
  const [checked, setChecked] = useState<Set<ExtractionOverwriteField>>(() =>
    allFields(overwrites)
  );

  // Every opening starts with all rows selected.
  useEffect(() => {
    if (visible) {
      setChecked(allFields(overwrites));
    }
  }, [visible, overwrites]);

  useWebEscapeClose(visible, onCancel);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        backdrop: {
          flex: 1,
          justifyContent: 'center',
          alignItems: 'center',
          paddingHorizontal: 24,
          backgroundColor: 'rgba(0,0,0,0.25)',
        },
        card: {
          backgroundColor: palette.surface,
          borderRadius: 12,
          borderWidth: StyleSheet.hairlineWidth,
          borderColor: palette.border,
          padding: 24,
          width: '100%',
          maxWidth: 480,
          maxHeight: '90%',
          gap: 16,
        },
        message: { color: palette.muted },
        row: { flexDirection: 'row', gap: 12, alignItems: 'flex-start' },
        checkbox: {
          width: 24,
          height: 24,
          borderRadius: 4,
          borderWidth: 2,
          borderColor: palette.tint,
          alignItems: 'center',
          justifyContent: 'center',
        },
        checkboxChecked: { backgroundColor: palette.tint },
        rowBody: { flex: 1, gap: 4 },
        valueLabel: { color: palette.muted, fontSize: 12 },
        contentScroll: { maxHeight: CONTENT_MAX_HEIGHT },
        actions: { flexDirection: 'row', gap: 12, marginTop: 8 },
        actionButton: { flex: 1, padding: 12 },
      }),
    [palette]
  );

  const toggle = (field: ExtractionOverwriteField) => {
    setChecked((previous) => {
      const next = new Set(previous);
      if (next.has(field)) {
        next.delete(field);
      } else {
        next.add(field);
      }
      return next;
    });
  };

  const renderValue = (field: ExtractionOverwriteField, value: string) => {
    if (field === 'issuedDateInput' || field === 'expireDateInput') {
      return <ThemedText>{formatDisplayDate(value)}</ThemedText>;
    }
    if (field === 'tagsInput') {
      const tags = parseTags(value);
      if (tags.length === 0) {
        return <ThemedText>{DISPLAY_EMPTY}</ThemedText>;
      }
      return (
        <View>
          {tags.map((tag) => (
            <ThemedText key={tag}>{`• ${tag}`}</ThemedText>
          ))}
        </View>
      );
    }
    if (field === 'content') {
      return (
        <ScrollView style={styles.contentScroll} nestedScrollEnabled>
          <ThemedText>{value}</ThemedText>
        </ScrollView>
      );
    }
    return <ThemedText>{value}</ThemedText>;
  };

  const selected = overwrites.filter((overwrite) => checked.has(overwrite.field));

  return (
    <Modal
      transparent
      animationType="fade"
      visible={visible}
      onRequestClose={onCancel}
      accessibilityViewIsModal
    >
      <View style={styles.backdrop}>
        <View style={styles.card}>
          <ThemedText type="title">Replace field values?</ThemedText>
          <ThemedText style={styles.message}>
            This extraction already used one of today&apos;s units. Choose the values to replace.
          </ThemedText>
          <ScrollView>
            <View style={{ gap: 16 }}>
              {overwrites.map((overwrite) => {
                const isChecked = checked.has(overwrite.field);
                return (
                  <View key={overwrite.field} style={styles.row}>
                    <Pressable
                      accessibilityRole="checkbox"
                      accessibilityState={{ checked: isChecked }}
                      accessibilityLabel={`Replace ${overwrite.label}`}
                      onPress={() => toggle(overwrite.field)}
                      style={[styles.checkbox, isChecked && styles.checkboxChecked]}
                    />
                    <View style={styles.rowBody}>
                      <ThemedText type="defaultSemiBold">{overwrite.label}</ThemedText>
                      <ThemedText style={styles.valueLabel}>Before</ThemedText>
                      {renderValue(overwrite.field, overwrite.before)}
                      <ThemedText style={styles.valueLabel}>After</ThemedText>
                      {renderValue(overwrite.field, overwrite.after)}
                    </View>
                  </View>
                );
              })}
            </View>
          </ScrollView>
          <View style={styles.actions}>
            <Button
              variant="outline"
              label="Cancel"
              onPress={onCancel}
              accessibilityLabel="Cancel"
              style={styles.actionButton}
            />
            <Button
              variant="primary"
              label="Replace selected"
              onPress={() => onConfirm(selected)}
              disabled={selected.length === 0}
              accessibilityLabel="Replace selected"
              style={styles.actionButton}
            />
          </View>
        </View>
      </View>
    </Modal>
  );
}
