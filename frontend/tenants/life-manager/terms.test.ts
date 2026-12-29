import { lifeManagerTerms } from '@/tenants/life-manager/terms';

describe('lifeManagerTerms', () => {
  it('uses the version that the backend requires', () => {
    expect(lifeManagerTerms.version).toBe('2026-12-29');
  });

  it('is a draft until the owner reviews the text', () => {
    expect(lifeManagerTerms.draft).toBe(true);
  });

  it('names Lifemancloud in the first section', () => {
    // Given the Terms
    // When the first section is read
    // Then it names the product
    expect(lifeManagerTerms.sections[0].body).toContain('Lifemancloud');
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

  it('tells the user about encrypted backups and how long deleted data stays', () => {
    const bodyOf = (heading: string) =>
      lifeManagerTerms.sections.find((section) => section.heading === heading)?.body;

    expect(bodyOf('Your content and backups')).toContain(
      'The app keeps encrypted backups of its database in Cloudflare R2. ' +
        'Cloudflare cannot read them. ' +
        'The backups are for recovery of the service. ' +
        'They do not replace your own backups. ' +
        'Data that you delete can stay in backups for up to 12 months.',
    );
    expect(bodyOf('Account end and data removal')).toContain(
      'Copies in backups expire within 12 months.',
    );
  });
});
