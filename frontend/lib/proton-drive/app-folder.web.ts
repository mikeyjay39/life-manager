import {
  NodeType,
  type MaybeNode,
  type NodeEntity,
  type ProtonDriveClient,
} from '@protontech/drive-sdk';

import { LEGACY_FOLDER_NAME, LIFEMANCLOUD_FOLDER_NAME } from './constants';

type FolderClient = Pick<
  ProtonDriveClient,
  'getMyFilesRootFolder' | 'iterateFolderChildren' | 'createFolder' | 'renameNode'
>;

function unwrapNode(maybeNode: MaybeNode): NodeEntity {
  if (!maybeNode.ok) {
    throw new Error('Proton Drive returned a degraded node.');
  }
  return maybeNode.value;
}

async function findChildFolder(
  client: FolderClient,
  parentUid: string,
  name: string
): Promise<NodeEntity | null> {
  for await (const child of client.iterateFolderChildren(parentUid, { type: NodeType.Folder })) {
    if (!child.ok) {
      continue;
    }
    if (child.value.name === name && child.value.type === NodeType.Folder) {
      return child.value;
    }
  }
  return null;
}

/**
 * Return the uid of the upload folder in My files.
 *
 * ```
 * ensureLifemancloudFolder
 *   |-- lifemancloud folder found --> return its uid
 *   |-- old folder found ----------> renameNode(uid, 'lifemancloud') --> return its uid
 *   |                                 `-- error --> throw, create nothing
 *   `-- none ----------------------> createFolder --> return its uid
 * ```
 */
export async function ensureLifemancloudFolder(client: FolderClient): Promise<string> {
  const rootUid = unwrapNode(await client.getMyFilesRootFolder()).uid;
  const current = await findChildFolder(client, rootUid, LIFEMANCLOUD_FOLDER_NAME);
  if (current) {
    return current.uid;
  }
  const legacy = await findChildFolder(client, rootUid, LEGACY_FOLDER_NAME);
  if (legacy) {
    await client.renameNode(legacy.uid, LIFEMANCLOUD_FOLDER_NAME);
    return legacy.uid;
  }
  return unwrapNode(await client.createFolder(rootUid, LIFEMANCLOUD_FOLDER_NAME)).uid;
}
