import { router } from 'expo-router';
import React, { useState } from 'react';
import { StyleSheet } from 'react-native';

import { ThemedText } from '@/components/themed-text';
import { Button, type ButtonProps } from '@/components/ui/button';
import { ManagerDataList, ManagerDataListRow } from '@/components/ui/manager-data-list';
import { ManagerFeedbackBanner, useManagerFeedback } from '@/components/ui/manager-feedback';
import { ManagerListSkeleton } from '@/components/ui/manager-list-skeleton';
import { ManagerScrollView } from '@/components/ui/manager-scroll-view';
import { ManagerSection } from '@/components/ui/manager-section';
import type { FiredAlertDto } from '@/lib/api/types';
import { formatDisplayDate } from '@/lib/format/display';
import { formatDaysLeft } from '@/tenants/lifemancloud/alert-display';
import { firedAlertKey, useFiredAlerts } from '@/tenants/lifemancloud/fired-alerts-context';

const EMPTY_MESSAGE = 'No alerts. Turn on reminders on a document that has an expiry date.';
const DAY_MS = 24 * 60 * 60 * 1000;

function daysFromNow(days: number): Date {
  return new Date(Date.now() + days * DAY_MS);
}

function openDocument(alert: FiredAlertDto) {
  router.push({ pathname: '/(tabs)/documents', params: { documentId: alert.document_id } });
}

/**
 * The fired Alerts of the user, with the actions on each one.
 *
 * ```text
 * sequenceDiagram
 *   participant User
 *   participant Screen as AlertsScreen
 *   participant Alerts as useFiredAlerts
 *   participant Router as expo-router
 *   User->>Screen: Dismiss | Snooze
 *   Screen->>Screen: disable the actions of the row
 *   Screen->>Alerts: dismiss | snooze
 *   Alerts-->>Screen: null | error message
 *   Screen-->>User: banner
 *   User->>Screen: Open Document
 *   Screen->>Router: push /(tabs)/documents?documentId=
 * ```
 */
export default function AlertsScreen() {
  const { alerts, status, error, refresh, dismiss, snooze } = useFiredAlerts();
  const { feedback, showSuccess, showError, dismiss: closeFeedback } = useManagerFeedback();
  const [busyKeys, setBusyKeys] = useState<ReadonlySet<string>>(new Set());

  const run = async (
    alert: FiredAlertDto,
    action: () => Promise<string | null>,
    successMessage: string
  ) => {
    const key = firedAlertKey(alert);
    setBusyKeys((keys) => new Set(keys).add(key));
    const errorMessage = await action();
    setBusyKeys((keys) => new Set([...keys].filter((item) => item !== key)));
    if (errorMessage !== null) {
      showError(errorMessage);
      return;
    }
    showSuccess(successMessage);
  };

  const snoozeForDays = (alert: FiredAlertDto, days: number) =>
    void run(alert, () => snooze(alert, daysFromNow(days)), 'Alert snoozed.');

  return (
    <ManagerScrollView title="Alerts">
      <ManagerSection
        title="Active alerts"
        secondaryActions={[
          { label: 'Refresh', onPress: () => void refresh(), accessibilityLabel: 'Refresh alerts' },
        ]}
      >
        {error ? <ManagerFeedbackBanner tone="error" message={error} /> : null}
        {feedback ? (
          <ManagerFeedbackBanner
            tone={feedback.tone}
            message={feedback.message}
            onDismiss={closeFeedback}
          />
        ) : null}
        {status === 'loading' ? (
          <ManagerListSkeleton accessibilityLabel="Loading alerts" />
        ) : null}
        {status === 'ready' && alerts.length === 0 ? (
          <ThemedText type="meta">{EMPTY_MESSAGE}</ThemedText>
        ) : null}
        {alerts.length > 0 ? (
          // The four actions do not fit the actions column, so they always wrap below.
          <ManagerDataList
            accessibilityLabel="Alert list"
            stackBelowWidth={Number.POSITIVE_INFINITY}
          >
            {alerts.map((alert) => (
              <FiredAlertRow
                key={firedAlertKey(alert)}
                alert={alert}
                busy={busyKeys.has(firedAlertKey(alert))}
                onDismiss={() => void run(alert, () => dismiss(alert), 'Alert dismissed.')}
                onSnooze={(days) => snoozeForDays(alert, days)}
              />
            ))}
          </ManagerDataList>
        ) : null}
      </ManagerSection>
    </ManagerScrollView>
  );
}

function FiredAlertRow({
  alert,
  busy,
  onDismiss,
  onSnooze,
}: {
  alert: FiredAlertDto;
  busy: boolean;
  onDismiss: () => void;
  onSnooze: (days: number) => void;
}) {
  const title = alert.document_title;
  const action = (label: string, accessibilityLabel: string, onPress: ButtonProps['onPress']) => (
    <Button
      variant="outline"
      label={label}
      onPress={onPress}
      disabled={busy}
      accessibilityLabel={accessibilityLabel}
      style={styles.action}
      labelStyle={styles.actionLabel}
    />
  );

  return (
    <ManagerDataListRow
      accessibilityLabel={`Alert for ${title}`}
      leading={formatDisplayDate(alert.expire_date)}
      cells={[
        { key: 'title', content: title, primary: true },
        { key: 'daysLeft', content: formatDaysLeft(alert.days_left) },
      ]}
      actions={
        <>
          {action('Open Document', `Open Document ${title}`, () => openDocument(alert))}
          {action('Dismiss', `Dismiss alert for ${title}`, onDismiss)}
          {action('Snooze until tomorrow', `Snooze ${title} until tomorrow`, () => onSnooze(1))}
          {action('Snooze 1 week', `Snooze ${title} for 1 week`, () => onSnooze(7))}
        </>
      }
    />
  );
}

const styles = StyleSheet.create({
  action: {
    paddingVertical: 8,
    paddingHorizontal: 12,
  },
  actionLabel: {
    fontSize: 14,
  },
});
