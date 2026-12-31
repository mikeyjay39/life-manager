import React, { useEffect, useMemo, useState } from 'react';
import { Pressable, StyleSheet, Switch, View } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/confirm-dialog';
import { TextInput } from '@/components/ui/text-input';
import { webFocusRingStyle } from '@/components/ui/web-focus-ring';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

import {
  leadDayLabel,
  MAX_LEAD_DAYS,
  parseLeadDayInput,
  removeLeadDayLabel,
} from './document-alerts-utils';
import type { DocumentAlerts } from './use-document-alerts';

const SWITCH_LABEL = 'Remind me before it expires';

export type DocumentAlertsControlProps = {
  alerts: DocumentAlerts;
  hasExpireDate: boolean;
  onSuccess: (message: string) => void;
  onError: (message: string) => void;
  /** The parent must not close on Escape while a dialog of this control is open. */
  onDialogVisibleChange: (visible: boolean) => void;
};

export function DocumentAlertsControl({
  alerts,
  hasExpireDate,
  onSuccess,
  onError,
  onDialogVisibleChange,
}: DocumentAlertsControlProps) {
  const palette = useColorPalette();
  const [leadDayInput, setLeadDayInput] = useState('');
  const [inputError, setInputError] = useState<string | null>(null);
  const [lastLeadDayToRemove, setLastLeadDayToRemove] = useState<number | null>(null);
  const dialogVisible = lastLeadDayToRemove !== null;

  useEffect(() => {
    onDialogVisibleChange(dialogVisible);
    return () => onDialogVisibleChange(false);
  }, [dialogVisible, onDialogVisibleChange]);

  const styles = useMemo(
    () =>
      StyleSheet.create({
        root: { gap: 8, marginBottom: 12 },
        row: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: 8 },
        label: { flexShrink: 1, fontSize: 14, color: palette.text },
        hint: { fontSize: 14, color: palette.muted },
        error: { fontSize: 14, color: palette.danger },
        chip: {
          flexDirection: 'row',
          alignItems: 'center',
          gap: 4,
          borderWidth: 1,
          borderColor: palette.border,
          borderRadius: 16,
          paddingLeft: 12,
          paddingRight: 4,
          paddingVertical: 2,
        },
        chipText: { fontSize: 14, color: palette.text },
        chipRemove: { paddingHorizontal: 8, paddingVertical: 2, borderRadius: 12 },
        chipRemoveText: { fontSize: 16, color: palette.muted },
        input: {
          flexGrow: 1,
          flexBasis: 140,
          maxWidth: 220,
          borderWidth: 1,
          borderColor: palette.border,
          borderRadius: 8,
          padding: 10,
          color: palette.text,
          backgroundColor: palette.background,
        },
        smallButton: { paddingVertical: 8, paddingHorizontal: 12 },
      }),
    [palette]
  );

  const report = async (action: Promise<string | null>, successMessage: string) => {
    const errorMessage = await action;
    if (errorMessage !== null) {
      onError(errorMessage);
      return false;
    }
    onSuccess(successMessage);
    return true;
  };

  const toggle = (on: boolean) =>
    void (on
      ? report(alerts.enable(), 'Reminders turned on.')
      : report(alerts.disable(), 'Reminders turned off.'));

  const removeLeadDay = (leadDays: number) =>
    void report(alerts.removeLeadDay(leadDays), 'Reminder removed.');

  const requestRemove = (leadDays: number) => {
    // The API turns alerts off with the last lead day, so ask first.
    if (alerts.leadDays.length === 1) {
      setLastLeadDayToRemove(leadDays);
      return;
    }
    removeLeadDay(leadDays);
  };

  const confirmLastRemove = () => {
    if (lastLeadDayToRemove !== null) {
      removeLeadDay(lastLeadDayToRemove);
    }
    setLastLeadDayToRemove(null);
  };

  const addLeadDay = async () => {
    const leadDays = parseLeadDayInput(leadDayInput);
    if (leadDays === null) {
      setInputError(`Enter a whole number from 0 to ${MAX_LEAD_DAYS}.`);
      return;
    }
    if (await report(alerts.addLeadDay(leadDays), 'Reminder added.')) {
      setLeadDayInput('');
    }
  };

  const changeLeadDayInput = (input: string) => {
    setLeadDayInput(input);
    setInputError(null);
  };

  return (
    <View style={styles.root}>
      <View style={styles.row}>
        <Switch
          value={alerts.enabled}
          onValueChange={toggle}
          disabled={alerts.status !== 'ready' || alerts.busy}
          accessibilityLabel={SWITCH_LABEL}
        />
        <ThemedText style={styles.label}>{SWITCH_LABEL}</ThemedText>
      </View>
      {!hasExpireDate ? (
        <ThemedText style={styles.hint}>Set an expiry date to turn on reminders.</ThemedText>
      ) : null}
      {alerts.status === 'loading' ? (
        <ThemedText style={styles.hint}>Loading reminders…</ThemedText>
      ) : null}
      {alerts.status === 'error' ? (
        <View style={styles.row}>
          <ThemedText style={styles.error}>{alerts.loadError}</ThemedText>
          <Button
            variant="outline"
            label="Retry"
            onPress={alerts.reload}
            accessibilityLabel="Retry loading reminders"
            style={styles.smallButton}
          />
        </View>
      ) : null}
      {alerts.enabled ? (
        <>
          <View style={styles.row}>
            {alerts.leadDays.map((leadDays) => (
              <View key={leadDays} style={styles.chip}>
                <ThemedText style={styles.chipText}>{leadDayLabel(leadDays)}</ThemedText>
                <Pressable
                  onPress={() => requestRemove(leadDays)}
                  disabled={alerts.busy}
                  accessibilityRole="button"
                  accessibilityLabel={removeLeadDayLabel(leadDays)}
                  style={({ focused }) => [
                    styles.chipRemove,
                    webFocusRingStyle(focused, palette.tint),
                  ]}
                >
                  <ThemedText style={styles.chipRemoveText}>×</ThemedText>
                </Pressable>
              </View>
            ))}
          </View>
          <View style={styles.row}>
            <TextInput
              value={leadDayInput}
              onChangeText={changeLeadDayInput}
              keyboardType="number-pad"
              placeholder="Days before expiry"
              placeholderTextColor={palette.icon}
              accessibilityLabel="Days before expiry"
              style={styles.input}
            />
            <Button
              variant="secondary"
              label="Add"
              onPress={() => void addLeadDay()}
              disabled={alerts.busy}
              accessibilityLabel="Add reminder"
              style={styles.smallButton}
            />
          </View>
          {inputError ? <ThemedText style={styles.error}>{inputError}</ThemedText> : null}
        </>
      ) : null}
      <ConfirmDialog
        visible={dialogVisible}
        title="Turn off reminders?"
        message="This is the last reminder. If you remove it, the reminders of this document turn off."
        confirmLabel="Turn off"
        destructive
        onConfirm={confirmLastRemove}
        onCancel={() => setLastLeadDayToRemove(null)}
      />
    </View>
  );
}
