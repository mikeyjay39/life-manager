import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react-native';

import { TermsLoadStatus } from '@/components/terms/terms-load-status';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';

function renderStatus(
  state: React.ComponentProps<typeof TermsLoadStatus>['state'],
  onRetry = vi.fn()
) {
  render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <TermsLoadStatus state={state} onRetry={onRetry} />
    </TenantThemeTestProvider>
  );
  return onRetry;
}

describe('TermsLoadStatus', () => {
  it('shows a labeled spinner while loading', () => {
    renderStatus({ status: 'loading' });

    expect(screen.getByLabelText('Loading the Terms of Service')).toBeTruthy();
    expect(screen.queryByText('Retry')).toBeNull();
  });

  it('shows the error message and calls retry', () => {
    const onRetry = renderStatus({ status: 'error', message: 'It failed.' });

    expect(screen.getByText('It failed.')).toBeTruthy();
    fireEvent.press(screen.getByLabelText('Retry loading the Terms of Service'));
    expect(onRetry).toHaveBeenCalledTimes(1);
  });
});
