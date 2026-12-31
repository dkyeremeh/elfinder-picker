'use strict';

import type {
  ElFinderFile,
  ElFinderInstance,
  FilePickerCallbackOptions,
  FileSelectedMessage,
  NavigateToFileMessage
} from './types';

/**
 * Helper function for elFinder's getFileCallback
 * Use this directly in your elFinder configuration
 *
 * @example
 * // In your elFinder page:
 * import { filePickerCallback } from 'elfinder-picker';
 *
 * $('#elfinder').elfinder({
 *   url: '/connector.php',
 *   getFileCallback: filePickerCallback
 * });
 */
export function filePickerCallback(
  file: ElFinderFile,
  _fm?: ElFinderInstance,
  options: FilePickerCallbackOptions = {}
): void {
  // Check if we're in an iframe (select mode)
  if (!window.parent || window.parent === window) {
    return; // Not in iframe, do nothing
  }

  const origin = options.origin || '*';

  // Send file data to parent window
  const message: FileSelectedMessage = {
    action: 'FILE_SELECTED',
    file: {
      url: file.url,
      name: file.name,
      mime: file.mime || 'application/octet-stream'
    }
  };
  window.parent.postMessage(message, origin);
}

/**
 * Create a configured file picker callback with custom options
 *
 * @param options - Configuration options
 * @returns Configured callback function
 * @example
 * import { createFilePickerCallback } from 'elfinder-picker';
 *
 * const callback = createFilePickerCallback({
 *   origin: 'https://yourdomain.com'
 * });
 *
 * $('#elfinder').elfinder({
 *   url: '/connector.php',
 *   getFileCallback: callback
 * });
 */
export function createFilePickerCallback(
  options: FilePickerCallbackOptions = {}
): (file: ElFinderFile, fm?: ElFinderInstance) => void {
  return function(file: ElFinderFile, fm?: ElFinderInstance) {
    filePickerCallback(file, fm, options);
  };
}

/**
 * Makes the elFinder instance open the folder of the file the parent picker was opened with.
 * Call it in elFinder's "before boot up" function.
 *
 * @example
 * $('#elfinder').elfinder(options, (fm) => enablePickerNavigation(fm));
 */
export function enablePickerNavigation(fm: ElFinderInstance): void {
  if (!window.parent || window.parent === window) return;

  // The parent may post before elFinder has loaded its root
  let pendingFileUrl: string | null = null;

  fm.bind('init', () => {
    if (pendingFileUrl) showFile(fm, pendingFileUrl);
    pendingFileUrl = null;
  });

  window.addEventListener('message', (event: MessageEvent<NavigateToFileMessage>) => {
    if (event.source !== window.parent) return;
    if (event.data?.action !== 'NAVIGATE_TO_FILE' || !event.data.path) return;

    if (fm.cwd()?.hash) showFile(fm, event.data.path);
    else pendingFileUrl = event.data.path;
  });
}

// Hashes can't be derived from a url, so walk down from the root folder by name
async function showFile(fm: ElFinderInstance, fileUrl: string): Promise<void> {
  const findChildHash = async (folderHash: string, name: string) => {
    const response = await fm.request({
      data: { cmd: 'open', target: folderHash },
      preventDefault: true
    });
    // preventDefault skips elFinder's file cache, and exec('open') only works for cached folders
    fm.updateCache(response);
    const { files } = response;
    return files.find((file) => file.name === name)?.hash;
  };

  const cwdHash = fm.cwd()?.hash;
  if (!cwdHash) return;

  const rootHash = fm.root(cwdHash);
  const rootUrl = fm.option('url', rootHash)?.replace(/\/+$/, '');
  if (!rootUrl || !fileUrl.startsWith(rootUrl + '/')) return;

  const names = fileUrl.slice(rootUrl.length + 1).split('/').map(decodeURIComponent);
  const fileName = names.pop() as string;

  let folderHash: string | undefined = rootHash;
  for (const folderName of names) {
    folderHash = await findChildHash(folderHash, folderName);
    if (!folderHash) return;
  }

  const fileHash = await findChildHash(folderHash, fileName);
  const selectFile = () => {
    if (fileHash) fm.trigger('selectfiles', { files: [fileHash] });
  };

  // The file list renders after exec resolves, so wait for it before selecting
  if (fm.cwd()?.hash === folderHash) {
    selectFile();
    return;
  }
  fm.one('cwdrender', selectFile);
  await fm.exec('open', folderHash);
}
