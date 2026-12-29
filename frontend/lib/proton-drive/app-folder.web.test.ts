import { describe, expect, it, vi } from 'vitest';

import { ensureLifemancloudFolder } from './app-folder.web';
import { LEGACY_FOLDER_NAME, LIFEMANCLOUD_FOLDER_NAME } from './constants';

vi.mock('@protontech/drive-sdk', () => ({ NodeType: { Folder: 'folder' } }));

function folderNode(uid: string, name: string) {
  return { ok: true, value: { uid, name, type: 'folder' } };
}

function fakeDriveClient(...folders: ReturnType<typeof folderNode>[]) {
  return {
    getMyFilesRootFolder: vi.fn().mockResolvedValue(folderNode('root', 'My files')),
    iterateFolderChildren: vi.fn(async function* () {
      yield* folders;
    }),
    createFolder: vi.fn().mockResolvedValue(folderNode('created', LIFEMANCLOUD_FOLDER_NAME)),
    renameNode: vi.fn().mockResolvedValue(folderNode('legacy', LIFEMANCLOUD_FOLDER_NAME)),
  };
}

type DriveClient = Parameters<typeof ensureLifemancloudFolder>[0];

const ensureFolder = (client: ReturnType<typeof fakeDriveClient>) =>
  ensureLifemancloudFolder(client as unknown as DriveClient);

describe('ensureLifemancloudFolder', () => {
  it('given only the legacy folder then renames it and keeps its uid', async () => {
    const client = fakeDriveClient(folderNode('legacy', LEGACY_FOLDER_NAME));

    await expect(ensureFolder(client)).resolves.toBe('legacy');

    expect(client.renameNode).toHaveBeenCalledExactlyOnceWith('legacy', LIFEMANCLOUD_FOLDER_NAME);
    expect(client.createFolder).not.toHaveBeenCalled();
  });

  it('given no folder then creates one folder', async () => {
    const client = fakeDriveClient();

    await expect(ensureFolder(client)).resolves.toBe('created');

    expect(client.createFolder).toHaveBeenCalledExactlyOnceWith('root', LIFEMANCLOUD_FOLDER_NAME);
    expect(client.renameNode).not.toHaveBeenCalled();
  });

  it('given the current folder then uses it without a rename or create', async () => {
    const client = fakeDriveClient(folderNode('current', LIFEMANCLOUD_FOLDER_NAME));

    await expect(ensureFolder(client)).resolves.toBe('current');

    expect(client.renameNode).not.toHaveBeenCalled();
    expect(client.createFolder).not.toHaveBeenCalled();
  });

  it('given both folders then uses the current folder and leaves the legacy folder', async () => {
    const client = fakeDriveClient(
      folderNode('legacy', LEGACY_FOLDER_NAME),
      folderNode('current', LIFEMANCLOUD_FOLDER_NAME)
    );

    await expect(ensureFolder(client)).resolves.toBe('current');

    expect(client.renameNode).not.toHaveBeenCalled();
    expect(client.createFolder).not.toHaveBeenCalled();
  });

  it('given the rename fails then throws that error and creates no folder', async () => {
    const client = fakeDriveClient(folderNode('legacy', LEGACY_FOLDER_NAME));
    const renameError = new Error('Name already exists');
    client.renameNode.mockRejectedValue(renameError);

    await expect(ensureFolder(client)).rejects.toBe(renameError);

    expect(client.createFolder).not.toHaveBeenCalled();
  });
});
