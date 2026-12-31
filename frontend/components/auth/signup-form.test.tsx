import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react-native';

import { SignupForm } from '@/components/auth/signup-form';
import type { TermsState } from '@/contexts/TermsContext';
import { serverTerms } from '@/lib/terms/terms-test-utils';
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

const TERMS_VERSION = '2027-01-01';
const TERMS_ERROR = 'You must accept the Terms of Service.';
const OUTDATED_MESSAGE =
  'The Terms of Service changed. Read and accept the current version.';

const reload = vi.fn<() => Promise<void>>();

function loaded(version = TERMS_VERSION): TermsState {
  return { status: 'loaded', terms: { ...serverTerms('Terms of Service'), version } };
}

function renderSignupForm(
  onSubmit = vi.fn().mockResolvedValue({ success: true }),
  termsState?: TermsState
) {
  const form = (state?: TermsState) => (
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <SignupForm onSubmit={onSubmit} terms={state && { state, reload }} />
    </TenantThemeTestProvider>
  );
  const view = render(form(termsState));
  return {
    onSubmit,
    ...view,
    setTermsState: (state: TermsState) => view.rerender(form(state)),
  };
}

function termsCheckboxState() {
  return screen.getByRole('checkbox').props.accessibilityState;
}

function expectFieldsKept() {
  expect(screen.getByLabelText('Email input').props.value).toBe('user@example.com');
  expect(screen.getByLabelText('Password input').props.value).toBe('password123');
  expect(screen.getByLabelText('Confirm password input').props.value).toBe('password123');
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
    it('given loaded Terms and unchecked box when submitting then shows terms error and does not submit', () => {
      // Given
      const { onSubmit } = renderSignupForm(undefined, loaded());
      fillValidFields();

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      expect(screen.getByText(TERMS_ERROR)).toBeTruthy();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('given loaded Terms and checked box when submitting then sends the terms version', async () => {
      // Given
      const { onSubmit } = renderSignupForm(undefined, loaded());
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
      const { onSubmit } = renderSignupForm(undefined, loaded());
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
      const { onSubmit } = renderSignupForm(undefined, loaded());

      fireEvent.press(screen.getByLabelText('Create account button'));

      expect(screen.getByText('Email is required.')).toBeTruthy();
      expect(screen.getByText('Password is required.')).toBeTruthy();
      expect(screen.getByText('Confirm your password.')).toBeTruthy();
      expect(screen.getByText(TERMS_ERROR)).toBeTruthy();
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('given loaded Terms when rendered then exposes checkbox role, state, and a Terms link', () => {
      renderSignupForm(undefined, loaded());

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

    it('given no Terms when submitting then has no checkbox and sends no version', async () => {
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

    it.each<[string, TermsState]>([
      ['loading', { status: 'loading' }],
      ['failed', { status: 'error', message: 'Could not load.' }],
    ])('given Terms %s then disables the checkbox and does not submit', (_name, state) => {
      // Given
      const { onSubmit } = renderSignupForm(undefined, state);
      fillValidFields();

      // When
      fireEvent.press(screen.getByLabelText('Terms agreement checkbox'));
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      expect(termsCheckboxState()).toEqual({ checked: false, disabled: true });
      expect(onSubmit).not.toHaveBeenCalled();
    });

    it('given Terms loading then shows the loading state', () => {
      renderSignupForm(undefined, { status: 'loading' });

      expect(screen.getByLabelText('Loading the Terms of Service')).toBeTruthy();
    });

    it('given a load error when pressing Retry then reloads the Terms', () => {
      renderSignupForm(undefined, { status: 'error', message: 'Could not load.' });

      fireEvent.press(screen.getByLabelText('Retry loading the Terms of Service'));

      expect(screen.getByText('Could not load.')).toBeTruthy();
      expect(reload).toHaveBeenCalledTimes(1);
    });

    it('given a checked box when the version changes then clears the box and keeps the fields', () => {
      // Given
      const { setTermsState } = renderSignupForm(undefined, loaded());
      fillValidFields();
      fireEvent.press(screen.getByLabelText('Terms agreement checkbox'));

      // When
      setTermsState({ status: 'loading' });
      setTermsState(loaded('2027-02-01'));

      // Then
      expect(termsCheckboxState()).toEqual({ checked: false, disabled: false });
      expectFieldsKept();
    });

    it('given a checked box when the same version loads again then keeps the box', () => {
      // Given
      const { setTermsState } = renderSignupForm(undefined, loaded());
      fireEvent.press(screen.getByLabelText('Terms agreement checkbox'));

      // When
      setTermsState({ status: 'loading' });
      setTermsState(loaded());

      // Then
      expect(termsCheckboxState()).toEqual({ checked: true, disabled: false });
    });

    it('given outdated Terms when submitting then shows the message, clears the box, and reloads', async () => {
      // Given
      const onSubmit = vi.fn().mockResolvedValue({
        success: false,
        error: OUTDATED_MESSAGE,
        termsOutdated: true,
      });
      renderSignupForm(onSubmit, loaded());
      fillValidFields();
      fireEvent.press(screen.getByLabelText('Terms agreement checkbox'));

      // When
      fireEvent.press(screen.getByLabelText('Create account button'));

      // Then
      expect(await screen.findByText(OUTDATED_MESSAGE)).toBeTruthy();
      expect(reload).toHaveBeenCalledTimes(1);
      expect(termsCheckboxState().checked).toBe(false);
      expectFieldsKept();
    });
  });
});
