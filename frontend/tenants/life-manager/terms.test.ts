import { lifeManagerTerms } from '@/tenants/life-manager/terms';

describe('lifeManagerTerms', () => {
  it('uses the version that the backend requires', () => {
    expect(lifeManagerTerms.version).toBe('2026-12-14');
  });

  it('is not a draft because the owner approved the text', () => {
    expect(lifeManagerTerms.draft).toBe(false);
  });

  it('has every required section heading', () => {
    expect(lifeManagerTerms.sections.map((section) => section.heading)).toEqual([
      'Acceptance of the terms',
      'Service "as is"',
      'Limitation of liability',
      'Not professional advice',
      'Your content and backups',
      'AI and OCR use',
      'Third-party storage',
      'Account end and data removal',
      'Changes to the terms',
    ]);
  });
});
