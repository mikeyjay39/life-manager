import React from 'react';
import { render, screen } from '@testing-library/react-native';

import { TermsContent } from '@/components/terms/terms-content';
import { TenantThemeTestProvider } from '@/lib/tenant/TenantThemeContext';
import { defaultResolvedTheme } from '@/lib/tenant/theme/defaults';
import type { TermsResponse } from '@/lib/api/types';
import { lifemancloudTerms } from '@/tenants/lifemancloud/terms';

const DRAFT_BANNER = 'Draft — owner review required before production';

function renderTermsContent(terms: TermsResponse) {
  return render(
    <TenantThemeTestProvider theme={defaultResolvedTheme}>
      <TermsContent terms={terms} />
    </TenantThemeTestProvider>
  );
}

describe('TermsContent', () => {
  it('shows the title, version, and last-updated date', () => {
    renderTermsContent(lifemancloudTerms);

    expect(screen.getByText('Terms of Service')).toBeTruthy();
    expect(screen.getByText('Version 2026-12-29')).toBeTruthy();
    expect(screen.getByText('Last updated 2026-12-29')).toBeTruthy();
  });

  it('shows every section heading and body', () => {
    renderTermsContent(lifemancloudTerms);

    for (const section of lifemancloudTerms.sections) {
      expect(screen.getByText(section.heading)).toBeTruthy();
      expect(screen.getByText(section.body)).toBeTruthy();
    }
    expect(screen.getByText('AI and OCR use')).toBeTruthy();
    expect(screen.getByText(/Cloudflare Workers AI/)).toBeTruthy();
  });

  it('shows the draft banner when the terms are a draft', () => {
    renderTermsContent({ ...lifemancloudTerms, draft: true });

    expect(screen.getByText(DRAFT_BANNER)).toBeTruthy();
  });

  it('shows no draft banner when the terms are final', () => {
    renderTermsContent({ ...lifemancloudTerms, draft: false });

    expect(screen.queryByText(DRAFT_BANNER)).toBeNull();
  });
});
