import type { TenantTerms } from '@/lib/tenant/types';

/**
 * Terms of Service for the lifemancloud tenant.
 *
 * Change `version` together with `LIFEMANCLOUD_TERMS_VERSION` in
 * `backend/libs/lifemancloud/src/lifemancloud_terms.rs` and in `e2e/helpers/terms.ts`.
 * The backend asks each user to accept again when the version changes.
 */
export const lifemancloudTerms: TenantTerms = {
  version: '2026-12-29',
  title: 'Terms of Service',
  lastUpdated: '2026-12-29',
  draft: false,
  sections: [
    {
      heading: 'Acceptance of the terms',
      body:
        'These terms are for Lifemancloud ("the app"). ' +
        'You must accept these terms before you use the app. ' +
        'Only adults who hold an account can use the app. ' +
        'You are responsible for your account and for all activity on it. ' +
        'Keep your password secret.',
    },
    {
      heading: 'Service "as is"',
      body:
        'The app is supplied "as is" and "as available". ' +
        'The owner gives no warranty of any kind, express or implied. ' +
        'The owner can change, stop, or remove the app or any part of it at any time.',
    },
    {
      heading: 'Limitation of liability',
      body:
        'To the maximum that the law allows, the owner is not liable for loss of data, ' +
        'loss of profit, or any direct, indirect, or consequential damage ' +
        'that comes from your use of the app.',
    },
    {
      heading: 'Not professional advice',
      body:
        'Health and Car data in the app are personal records only. ' +
        'The app does not give medical, mechanical, legal, or financial advice. ' +
        'Speak to a qualified professional before you make a decision.',
    },
    {
      heading: 'Your content and backups',
      body:
        'You own the content that you put in the app. ' +
        'You are responsible for your own backups. ' +
        'Do not use the app as the only copy of important records. ' +
        'The app keeps encrypted backups of its database in Cloudflare R2. ' +
        'Cloudflare cannot read them. ' +
        'The backups are for recovery of the service. ' +
        'They do not replace your own backups. ' +
        'Data that you delete can stay in backups for up to 12 months.',
    },
    {
      heading: 'AI and OCR use',
      body:
        'When you use "Extract From File", the app sends the image or the PDF text ' +
        'to Cloudflare Workers AI. ' +
        'When you use "Scan Document", you take a photo with the camera of your device. ' +
        'The app sends that photo to Cloudflare Workers AI, ' +
        'and then deletes it from your device. ' +
        'Cloudflare does not train on this content and does not keep it. ' +
        'AI output can be wrong. ' +
        'You must check each field before you save.',
    },
    {
      heading: 'Third-party storage',
      body:
        'When you use Proton Drive, files go directly between your browser and Proton. ' +
        'The app backend does not see the file bytes. ' +
        "Proton's own terms apply to the files that you keep in Proton Drive.",
    },
    {
      heading: 'Account end and data removal',
      body:
        'You can ask the owner to close your account at any time. ' +
        'The owner can close an account that breaks these terms. ' +
        'When an account closes, the owner removes its data from the app. ' +
        'Files in Proton Drive stay in your Proton account. ' +
        'Copies in backups expire within 12 months.',
    },
    {
      heading: 'Changes to the terms',
      body:
        'The owner can publish a new version of these terms. ' +
        'You must accept the new version at your next sign-in before you can continue to use the app.',
    },
  ],
};
