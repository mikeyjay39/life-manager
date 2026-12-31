import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { TermsContent } from '@/components/terms/terms-content';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TermsResponse } from '@/lib/api/types';
import { serverTerms } from '@/lib/terms/terms-test-utils';

const DRAFT_BANNER = 'Draft — owner review required before production';

const TERMS: TermsResponse = {
  ...serverTerms('Terms of Service'),
  sections: [
    { heading: 'First heading', body: 'First body' },
    { heading: 'Second heading', body: 'Second body' },
  ],
};

function renderTermsContent(terms: TermsResponse) {
  return render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <TermsContent terms={terms} />
    </TenantThemeTestProvider>
  );
}

describe('TermsContent', () => {
  it('shows the title, version, and last-updated date', () => {
    renderTermsContent(TERMS);

    expect(screen.getByText('Terms of Service')).toBeTruthy();
    expect(screen.getByText('Version 2027-01-01')).toBeTruthy();
    expect(screen.getByText('Last updated 2027-01-02')).toBeTruthy();
  });

  it('shows every section heading and body', () => {
    renderTermsContent(TERMS);

    for (const section of TERMS.sections) {
      expect(screen.getByText(section.heading)).toBeTruthy();
      expect(screen.getByText(section.body)).toBeTruthy();
    }
  });

  it('shows the draft banner when the terms are a draft', () => {
    renderTermsContent({ ...TERMS, draft: true });

    expect(screen.getByText(DRAFT_BANNER)).toBeTruthy();
  });

  it('shows no draft banner when the terms are final', () => {
    renderTermsContent({ ...TERMS, draft: false });

    expect(screen.queryByText(DRAFT_BANNER)).toBeNull();
  });
});
