import React from 'react';
import { Platform } from 'react-native';
import { cleanup, fireEvent, render, screen } from '@testing-library/react-native';

import { formatDisplayDate } from '@/lib/format/display';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';

import type { ExtractionOverwrite } from './document-create-form-utils';
import { ExtractionOverwriteModal } from './extraction-overwrite-modal';

const titleRow: ExtractionOverwrite = {
  field: 'title',
  label: 'Title',
  before: 'Old title',
  after: 'New title',
};
const contentRow: ExtractionOverwrite = {
  field: 'content',
  label: 'Content',
  before: 'Old content',
  after: 'New content',
};
const dateRow: ExtractionOverwrite = {
  field: 'expireDateInput',
  label: 'Expire date',
  before: '2025-01-01',
  after: '2026-02-03',
};
const tagsRow: ExtractionOverwrite = {
  field: 'tagsInput',
  label: 'Tags',
  before: 'a, b',
  after: 'c',
};

function renderModal(overwrites: ExtractionOverwrite[]) {
  const onConfirm = vi.fn();
  const onCancel = vi.fn();
  render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <ExtractionOverwriteModal
        visible
        overwrites={overwrites}
        onConfirm={onConfirm}
        onCancel={onCancel}
      />
    </TenantThemeTestProvider>
  );
  return { onConfirm, onCancel };
}

describe('ExtractionOverwriteModal', () => {
  it('given rows when shown then lists Before and After values and the unit notice', () => {
    renderModal([titleRow, contentRow]);
    expect(screen.getByText('Old title')).toBeTruthy();
    expect(screen.getByText('New title')).toBeTruthy();
    expect(screen.getAllByText('Before')).toHaveLength(2);
    expect(screen.getAllByText('After')).toHaveLength(2);
    expect(screen.getByText(/already used one of today's units/)).toBeTruthy();
  });

  it('given date and tag rows then formats dates and lists tags', () => {
    renderModal([dateRow, tagsRow]);
    expect(screen.getByText(formatDisplayDate('2025-01-01'))).toBeTruthy();
    expect(screen.getByText(formatDisplayDate('2026-02-03'))).toBeTruthy();
    expect(screen.getByText('• a')).toBeTruthy();
    expect(screen.getByText('• c')).toBeTruthy();
  });

  it('given a row when the user presses it then its checkbox state changes', () => {
    renderModal([titleRow]);
    const checkbox = () => screen.getByLabelText('Replace Title').props;
    expect(checkbox().accessibilityRole).toBe('checkbox');
    expect(checkbox()['aria-checked']).toBe(true);
    fireEvent.press(screen.getByLabelText('Replace Title'));
    expect(checkbox()['aria-checked']).toBe(false);
  });

  it('given a cleared row when Replace selected pressed then confirms the other row', () => {
    const { onConfirm } = renderModal([titleRow, contentRow]);
    fireEvent.press(screen.getByLabelText('Replace Title'));
    fireEvent.press(screen.getByLabelText('Replace selected'));
    expect(onConfirm).toHaveBeenCalledWith([contentRow]);
  });

  it('given every row cleared then Replace selected is disabled', () => {
    renderModal([titleRow]);
    fireEvent.press(screen.getByLabelText('Replace Title'));
    expect(screen.getByLabelText('Replace selected').props.accessibilityState?.disabled).toBe(
      true
    );
  });

  it('given Cancel pressed then calls onCancel', () => {
    const { onCancel, onConfirm } = renderModal([titleRow]);
    fireEvent.press(screen.getByLabelText('Cancel'));
    expect(onCancel).toHaveBeenCalledTimes(1);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('given web Escape then calls onCancel', () => {
    const originalOs = Platform.OS;
    const listeners: ((event: { key: string; preventDefault: () => void }) => void)[] = [];
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => 'web' });
    vi.stubGlobal('window', {
      addEventListener: (_type: string, handler: (typeof listeners)[number]) => {
        listeners.push(handler);
      },
      removeEventListener: (_type: string, handler: (typeof listeners)[number]) => {
        const index = listeners.indexOf(handler);
        if (index >= 0) {
          listeners.splice(index, 1);
        }
      },
    });
    const { onCancel } = renderModal([titleRow]);

    listeners.forEach((handler) => handler({ key: 'Escape', preventDefault: vi.fn() }));

    expect(onCancel).toHaveBeenCalledTimes(1);
    cleanup();
    vi.unstubAllGlobals();
    Object.defineProperty(Platform, 'OS', { configurable: true, get: () => originalOs });
  });
});
