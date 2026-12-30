import React, { useState } from 'react';
import { View, TextInput, StyleSheet } from 'react-native';
import { Link } from 'expo-router';

import { TermsLoadStatus } from '@/components/terms/terms-load-status';
import { ThemedText } from '@/components/themed-text';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { FieldLabel } from '@/components/ui/field-label';
import type { TermsLoader } from '@/contexts/TermsContext';
import { useColorPalette } from '@/lib/tenant/TenantThemeContext';

const MIN_PASSWORD_LEN = 8;
const TERMS_REQUIRED_MESSAGE = 'You must accept the Terms of Service.';

type FieldErrors = {
  email?: string;
  password?: string;
  confirmPassword?: string;
  terms?: string;
};

type SignupFormProps = {
  onSubmit: (
    email: string,
    password: string,
    acceptedTermsVersion?: string
  ) => Promise<{ success: boolean; error?: string; termsOutdated?: boolean }>;
  loading?: boolean;
  /** Server Terms. When set, the form requires the Terms checkbox. */
  terms?: TermsLoader;
};

type TermsAgreement = {
  requireTerms: boolean;
  termsAccepted: boolean;
};

function validateFields(
  email: string,
  password: string,
  confirmPassword: string,
  { requireTerms, termsAccepted }: TermsAgreement
): FieldErrors {
  const errors: FieldErrors = {};
  const trimmedEmail = email.trim();

  if (!trimmedEmail) {
    errors.email = 'Email is required.';
  } else if (!trimmedEmail.includes('@') || !trimmedEmail.includes('.')) {
    errors.email = 'Enter a valid email address.';
  }

  if (!password.trim()) {
    errors.password = 'Password is required.';
  } else if (password.length < MIN_PASSWORD_LEN) {
    errors.password = `Password must be at least ${MIN_PASSWORD_LEN} characters.`;
  }

  if (!confirmPassword.trim()) {
    errors.confirmPassword = 'Confirm your password.';
  } else if (password !== confirmPassword) {
    errors.confirmPassword = 'Passwords do not match.';
  }

  if (requireTerms && !termsAccepted) {
    errors.terms = TERMS_REQUIRED_MESSAGE;
  }

  return errors;
}

export function SignupForm({
  onSubmit,
  loading: externalLoading = false,
  terms,
}: SignupFormProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [confirmPassword, setConfirmPassword] = useState('');
  // The version, not a boolean: a new version then shows a clear box.
  const [acceptedVersion, setAcceptedVersion] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<FieldErrors>({});
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const palette = useColorPalette();
  const isBusy = loading || externalLoading;
  const loadedVersion = terms?.state.status === 'loaded' ? terms.state.terms.version : null;
  const termsAccepted = loadedVersion !== null && acceptedVersion === loadedVersion;

  const handleSignup = async () => {
    const errors = validateFields(email, password, confirmPassword, {
      requireTerms: terms !== undefined,
      termsAccepted,
    });
    if (Object.keys(errors).length > 0) {
      setFieldErrors(errors);
      return;
    }

    setFieldErrors({});
    setSubmitError(null);
    setLoading(true);
    try {
      const result = await onSubmit(
        email.trim(),
        password,
        acceptedVersion ?? undefined
      );
      if (!result.success) {
        setSubmitError(result.error ?? 'Unknown error occurred.');
      }
      if (result.termsOutdated) {
        setAcceptedVersion(null);
        void terms?.reload();
      }
    } finally {
      setLoading(false);
    }
  };

  const handleEmailChange = (text: string) => {
    setEmail(text);
    if (fieldErrors.email) {
      setFieldErrors((prev) => ({ ...prev, email: undefined }));
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  const handlePasswordChange = (text: string) => {
    setPassword(text);
    if (fieldErrors.password) {
      setFieldErrors((prev) => ({ ...prev, password: undefined }));
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  const handleTermsChange = (checked: boolean) => {
    setAcceptedVersion(checked ? loadedVersion : null);
    if (checked && fieldErrors.terms) {
      setFieldErrors((prev) => ({ ...prev, terms: undefined }));
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  const handleConfirmPasswordChange = (text: string) => {
    setConfirmPassword(text);
    if (fieldErrors.confirmPassword) {
      setFieldErrors((prev) => ({ ...prev, confirmPassword: undefined }));
    }
    if (submitError) {
      setSubmitError(null);
    }
  };

  return (
    <View style={styles.formContainer}>
      <FieldLabel label="Email" required style={styles.label} />
      <TextInput
        style={[
          styles.input,
          fieldErrors.email ? styles.inputWithError : styles.inputDefaultSpacing,
          {
            backgroundColor: palette.background,
            borderColor: fieldErrors.email ? palette.danger : palette.border,
            color: palette.text,
          },
        ]}
        value={email}
        onChangeText={handleEmailChange}
        placeholder="Enter your email"
        placeholderTextColor={palette.muted}
        autoCapitalize="none"
        autoCorrect={false}
        keyboardType="email-address"
        editable={!isBusy}
        accessibilityLabel="Email input"
        aria-required
        accessibilityHint={fieldErrors.email ?? 'Enter your email address'}
        accessibilityState={{ invalid: !!fieldErrors.email }}
      />
      {fieldErrors.email ? (
        <ThemedText style={[styles.errorText, { color: palette.danger }]}>
          {fieldErrors.email}
        </ThemedText>
      ) : null}

      <FieldLabel label="Password" required style={styles.label} />
      <TextInput
        style={[
          styles.input,
          fieldErrors.password ? styles.inputWithError : styles.inputDefaultSpacing,
          {
            backgroundColor: palette.background,
            borderColor: fieldErrors.password ? palette.danger : palette.border,
            color: palette.text,
          },
        ]}
        value={password}
        onChangeText={handlePasswordChange}
        placeholder="Choose a password"
        placeholderTextColor={palette.muted}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        editable={!isBusy}
        accessibilityLabel="Password input"
        aria-required
        accessibilityHint={fieldErrors.password ?? 'Choose a password'}
        accessibilityState={{ invalid: !!fieldErrors.password }}
      />
      {fieldErrors.password ? (
        <ThemedText style={[styles.errorText, { color: palette.danger }]}>
          {fieldErrors.password}
        </ThemedText>
      ) : null}

      <FieldLabel label="Confirm password" required style={styles.label} />
      <TextInput
        style={[
          styles.input,
          fieldErrors.confirmPassword ? styles.inputWithError : styles.inputDefaultSpacing,
          {
            backgroundColor: palette.background,
            borderColor: fieldErrors.confirmPassword ? palette.danger : palette.border,
            color: palette.text,
          },
        ]}
        value={confirmPassword}
        onChangeText={handleConfirmPasswordChange}
        placeholder="Re-enter your password"
        placeholderTextColor={palette.muted}
        secureTextEntry
        autoCapitalize="none"
        autoCorrect={false}
        editable={!isBusy}
        returnKeyType="go"
        onSubmitEditing={() => {
          if (!isBusy) {
            void handleSignup();
          }
        }}
        accessibilityLabel="Confirm password input"
        aria-required
        accessibilityHint={fieldErrors.confirmPassword ?? 'Re-enter your password'}
        accessibilityState={{ invalid: !!fieldErrors.confirmPassword }}
      />
      {fieldErrors.confirmPassword ? (
        <ThemedText style={[styles.errorText, { color: palette.danger }]}>
          {fieldErrors.confirmPassword}
        </ThemedText>
      ) : null}

      {terms ? (
        <>
          <Checkbox
            checked={termsAccepted}
            onChange={handleTermsChange}
            accessibilityLabel="Terms agreement checkbox"
            error={fieldErrors.terms}
            disabled={isBusy || loadedVersion === null}
          >
            <ThemedText>
              I agree to the{' '}
              <Link href="/terms" accessibilityLabel="Terms of Service link">
                <ThemedText type="link">Terms of Service</ThemedText>
              </Link>
            </ThemedText>
          </Checkbox>
          {terms.state.status !== 'loaded' ? (
            <View style={styles.termsStatus}>
              <TermsLoadStatus state={terms.state} onRetry={terms.reload} />
            </View>
          ) : null}
        </>
      ) : null}

      {submitError ? (
        <ThemedText
          accessibilityRole="alert"
          style={[styles.submitErrorText, { color: palette.danger }]}
        >
          {submitError}
        </ThemedText>
      ) : null}

      <Button
        label="Create Account"
        onPress={() => void handleSignup()}
        disabled={isBusy}
        loading={isBusy}
        accessibilityLabel="Create account button"
        accessibilityHint="Tap to create your account"
        style={styles.button}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  formContainer: {
    width: '100%',
  },
  label: {
    fontSize: 16,
    marginBottom: 8,
    fontWeight: '600',
  },
  input: {
    borderWidth: 1,
    borderRadius: 8,
    padding: 12,
    fontSize: 16,
  },
  inputDefaultSpacing: {
    marginBottom: 20,
  },
  inputWithError: {
    marginBottom: 6,
  },
  errorText: {
    fontSize: 14,
    marginBottom: 14,
  },
  termsStatus: {
    marginBottom: 16,
  },
  submitErrorText: {
    fontSize: 14,
    marginBottom: 8,
    textAlign: 'center',
  },
  button: {
    padding: 16,
    marginTop: 8,
  },
});
