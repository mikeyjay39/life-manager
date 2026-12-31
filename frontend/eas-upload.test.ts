/// <reference types="node" />
/**
 * Guards what `eas build` uploads. The repo holds decrypted secrets, and the root
 * `.easignore` is the only barrier. These tests read file paths only, not secret content.
 */
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ignore, { type Ignore } from 'ignore';

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const SECRET_EXTENSIONS = [
  'pem',
  'key',
  'crt',
  'cer',
  'der',
  'jks',
  'keystore',
  'p8',
  'p12',
  'pfx',
  'mobileprovision',
];

const SECRET_NAME_PATTERNS = [
  '.env',
  '.env.*',
  '*.env',
  'certs/',
  'credentials.json',
  ...SECRET_EXTENSIONS.map((extension) => `*.${extension}`),
];

const readRepoFile = (repoPath: string) => readFileSync(path.join(REPO_ROOT, repoPath), 'utf8');

// The same rules as eas-cli, which uses this package to read .easignore.
const uploadIgnore = ignore().add('.git\nnode_modules').add(readRepoFile('.easignore'));

const gitCryptPatterns = readRepoFile('.gitattributes')
  .split('\n')
  .filter((line) => line.includes('filter=git-crypt'))
  .map((line) => line.trim().split(/\s+/)[0]);

function listUploadedPaths(matcher: Ignore, folder = ''): string[] {
  const entries = readdirSync(path.join(REPO_ROOT, folder), { withFileTypes: true });
  return entries.flatMap((entry) => {
    const repoPath = path.posix.join(folder, entry.name);
    // Dirent does not follow symlinks, so a symlink counts as a file.
    if (entry.isDirectory()) {
      return matcher.ignores(`${repoPath}/`) ? [] : listUploadedPaths(matcher, repoPath);
    }
    return matcher.ignores(repoPath) ? [] : [repoPath];
  });
}

describe('EAS upload', () => {
  const uploaded = listUploadedPaths(uploadIgnore);

  it('has git-crypt patterns to check', () => {
    // Given .gitattributes
    // When the git-crypt patterns are read
    // Then the list is not empty
    expect(gitCryptPatterns).not.toEqual([]);
  });

  it('contains no git-crypt, env, key, cert, or keystore file', () => {
    // Given the sensitive path rules
    const sensitive = ignore().add(gitCryptPatterns).add(SECRET_NAME_PATTERNS);

    // When the files of the real tree are checked
    const leaked = uploaded.filter((repoPath) => sensitive.ignores(repoPath));

    // Then none is sensitive
    expect(leaked).toEqual([]);
  });

  it.each(gitCryptPatterns)('excludes a future file that matches %s', (pattern) => {
    // Given a sample path for a git-crypt pattern
    const sample = pattern.replaceAll('**', 'nested').replaceAll('*', 'sample');

    // When the upload rules are applied under frontend/
    // Then the path is excluded
    expect(uploadIgnore.ignores(path.posix.join('frontend', sample))).toBe(true);
  });

  it.each([
    'frontend/.env',
    'frontend/.env.local',
    'frontend/.prod.env',
    'frontend/prod.env',
    'frontend/certs/a.txt',
    'frontend/nested/certs/a.txt',
    'frontend/nested/certs/deep/a.txt',
    'frontend/credentials.json',
    ...SECRET_EXTENSIONS.map((extension) => `frontend/nested/a.${extension}`),
  ])('excludes %s', (repoPath) => {
    // Given a secret path
    // When the upload rules are applied
    // Then the path is excluded
    expect(uploadIgnore.ignores(repoPath)).toBe(true);
  });

  it('contains the app files, and only files from frontend/', () => {
    // Given the upload list
    // When the necessary files are searched
    // Then they are present, so the checks above are not empty
    expect(uploaded).toEqual(
      expect.arrayContaining([
        'frontend/app.config.ts',
        'frontend/app-variants.json',
        'frontend/app.json',
        'frontend/eas.json',
        'frontend/package.json',
        'frontend/lib/proton-drive/keys.web.ts',
      ])
    );
    expect(uploaded.filter((repoPath) => !repoPath.startsWith('frontend/'))).toEqual([]);
  });

  it('has no second .easignore under frontend/', () => {
    // Given the frontend folder
    // When .easignore files are searched
    // Then there is none
    expect(existsSync(path.join(REPO_ROOT, 'frontend/.easignore'))).toBe(false);
    expect(uploaded.filter((repoPath) => repoPath.endsWith('.easignore'))).toEqual([]);
  });
});

describe('CI path filter', () => {
  it.each(['.easignore', '.gitattributes'])('runs the frontend tests when %s changes', (file) => {
    // Given the frontend filter of the CI workflow
    const workflow = readRepoFile('.github/workflows/main.yml');
    const frontendFilter = workflow.match(/^ +frontend:\n((?: +- .*\n)+)/m)?.[1];

    // When its paths are read
    // Then the file is one of them
    expect(frontendFilter).toContain(`- '${file}'`);
  });
});
