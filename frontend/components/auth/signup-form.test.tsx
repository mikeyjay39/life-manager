import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';

import { SignupForm } from '@/components/auth/signup-form';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';

vi.mock('expo-router', async () => {
  const { Text } = await import('react-native');
  return {
    Link: ({
      children,
      href,
      accessibilityLabel,
    }: {
      children: React.ReactNode;
      href: string;
      accessibilityLabel?: string;
    }) => (
      <Text testID={`link-${href}`} accessibilityLabel={accessibilityLabel}>
        {children}
      </Text>
    ),
  };
});

const TERMS_VERSION = '2026-12-01';
const TERMS_ERROR = 'You must accept the Terms of Service.';
const RELOAD_MESSAGE =
  'The Terms of Service changed. Reload the page and accept the current version.';

function renderSignupForm(
  onSubmit = vi.fn().mockResolvedValue({ success: true }),
  termsVersion?: string
) {
  return {
    onSubmit,
    ...render(
      <TenantThemeTestProvider theme={defaultResolvedTheme}>
        <SignupForm onSubmit={onSubmit} termsVersion={termsVersion} />
      </TenantThemeTestProvider>
    ),
  };
}

function fillValidFields() {
  fireEvent.changeText(screen.getByLabelText('Email input'), 'user@example.com');
  fireEvent.changeText(screen.getByLabelText('Password input'), 'password123');
  fireEvent.changeText(screen.getByLabelText('Confirm password input'), 'password123');
}

describe('SignupForm', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('shows required errors when submitting an empty form', () => {
    const { onSubmit } = renderSignupForm();

    fireEvent.press(screen.getByLabelText('Create account button'));

    expect(screen.getByText('Email is required.')).toBeTruthy();
    expect(screen.getByText('Password is required.')).toBeTruthy();
    expect(screen.getByText('Confirm your password.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('shows password mismatch error', () => {
    const { onSubmit } = renderSignupForm();

    fireEvent.changeText(screen.getByLabelText('Email input'), 'user@example.com');
    fireEvent.changeText(screen.getByLabelText('Password input'), 'password123');
    fireEvent.changeText(screen.getByLabelText('Confirm password input'), 'different');
    fireEvent.press(screen.getByLabelText('Create account button'));

    expect(screen.getByText('Passwords do not match.')).toBeTruthy();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('submits trimmed email and password when valid', async () => {
    const onSubmit = vi.fn().mockResolvedValue({ success: true });
    renderSignupForm(onSubmit);

    fireEvent.changeText(screen.getByLabelText('Email input'), ' user@example.com ');
    fireEvent.changeText(screen.getByLabelText('Password input'), 'password123');
    fireEvent.changeText(screen.getByLabelText('Confirm password input'), 'password123');
    fireEvent.press(screen.getByLabelText('Create account button'));

    await waitFor(() => {
      expect(onSubmit).toHaveBeenCalledWith('user@example.com', 'password123', undefined);
    });
  });

  it('shows inline error when signup is rejected', async () => {
    const onSubmit = vi.fn().mockResolvedValue({
      success: false,
      error: 'An account with this email already exists.',
    });
    renderSignupForm(onSubmit);

    fireEvent.changeText(screen.getByLabelText('Email input'), 'user@example.com');
    fireEvent.changeText(screen.getByLabelText('Password input'), 'password123');
    fireEvent.changeText(screen.getByLabelText('Confirm password input'), 'password123');
    fireEvent.press(screen.getByLabelText('Create account button'));

    await waitFor(() => {
      expect(screen.getByText('An account with this email already exists.')).toBeTruthy();
    });
  });

  describe('with Terms of Service', () => {
    it('given terms version and unchecked box when submitting then shows terms error and does not submit', () => {
      // Given
      const { onSubmit } = renderSignupForm(undefined, TERMS_VERSION);
      fillValidFields();

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      expect(screen.getByText(TERMS_ERROR)).toBeTruthy();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('given terms version and checked box when submitting then sends the terms version', async () => {
      // Given
      const { onSubmit } = renderSignupForm(undefined, TERMS_VERSION);
      fillValidFields();
      fireEvent.press(screen.getByLabelText('Terms agreement checkbox'));

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledWith('user@example.com', 'password123', TERMS_VERSION);
      });
      expect(screen.queryByText(TERMS_ERROR)).toBeNull();
    });

    it('given box checked then unchecked when submitting then shows terms error again', () => {
      // Given
      const { onSubmit } = renderSignupForm(undefined, TERMS_VERSION);
      fillValidFields();
      const box = screen.getByLabelText('Terms agreement checkbox');
      fireEvent.press(box);
      fireEvent.press(box);

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      expect(screen.getByText(TERMS_ERROR)).toBeTruthy();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('given empty form and unchecked box when submitting then shows all errors together', () => {
      const { onSubmit } = renderSignupForm(undefined, TERMS_VERSION);

      fireEvent.press(screen.getByLabelText('Create account button'));

      expect(screen.getByText('Email is required.')).toBeTruthy();
      expect(screen.getByText('Password is required.')).toBeTruthy();
      expect(screen.getByText('Confirm your password.')).toBeTruthy();
      expect(screen.getByText(TERMS_ERROR)).toBeTruthy();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('given terms version when rendered then exposes checkbox role, state, and a Terms link', () => {
      renderSignupForm(undefined, TERMS_VERSION);

      const box = screen.getByRole('checkbox');
      expect(box.props.accessibilityLabel).toBe('Terms agreement checkbox');
      expect(box.props.accessibilityState).toEqual(expect.objectContaining({ checked: false }));
      expect(screen.getByText(/I agree to the/)).toBeTruthy();
      expect(screen.getByTestId('link-/terms')).toBeTruthy();
      expect(screen.getByLabelText('Terms of Service link')).toBeTruthy();

      fireEvent.press(box);

      expect(screen.getByRole('checkbox').props.accessibilityState).toEqual(
        expect.objectContaining({ checked: true })
      );
    });

    it('given no terms version when submitting then has no checkbox and sends no version', async () => {
      // Given
      const { onSubmit } = renderSignupForm();
      fillValidFields();

      // Then
      expect(screen.queryByLabelText('Terms agreement checkbox')).toBeNull();

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      await waitFor(() => {
        expect(onSubmit).toHaveBeenCalledWith('user@example.com', 'password123', undefined);
      });
    });

    it('given API reload message when submitting then shows it as the submit error', async () => {
      // Given
      const onSubmit = vi.fn().mockResolvedValue({ success: false, error: RELOAD_MESSAGE });
      renderSignupForm(onSubmit, TERMS_VERSION);
      fillValidFields();
      fireEvent.press(screen.getByLabelText('Terms agreement checkbox'));

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      await waitFor(() => {
        expect(screen.getByText(RELOAD_MESSAGE)).toBeTruthy();
      });
    });
  });
});
