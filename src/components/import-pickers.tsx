// import-pickers.tsx — the browser's pickers behind Import, wherever it is offered (the library's page, a phone's
// bar): one of files, one of a folder, and what is picked imported, the library's page and totals then read again.
// `inputs` is what the pickers open from, drawn by whoever offers Import. `onPicked`: told once something is.
import { useCallback, useRef, type ChangeEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { PAGES, TOTALS } from '@/routes/library/data';

// (Loaded at the first press or drop.)
export const libraryImport = () => import('@/lib/library-import');

export function useImportPickers({ filesId, folderId, onPicked }: { filesId?: string; folderId?: string; onPicked?: () => void } = {}) {
  const client = useQueryClient();
  const reread = useCallback(() => Promise.all([client.invalidateQueries({ queryKey: PAGES }), client.invalidateQueries({ queryKey: TOTALS })]), [client]);
  const files = useRef<HTMLInputElement>(null), folder = useRef<HTMLInputElement>(null);
  // The picker, once what it offers has come (the first press loads it).
  const pickFiles = useCallback(() => {
    libraryImport().then(({ PICK_ACCEPT }) => {
      const input = files.current;
      if (!input) return;
      input.accept = PICK_ACCEPT;
      input.click();
    }, (err) => console.error(err));
  }, []);
  const pickFolder = useCallback(() => {
    const input = folder.current;
    if (!input) return;
    input.webkitdirectory = true;   // (no attribute of React's)
    input.click();
  }, []);
  const picked = (take: (module: Awaited<ReturnType<typeof libraryImport>>, chosen: File[]) => unknown) => (e: ChangeEvent<HTMLInputElement>) => {
    const chosen = [...(e.currentTarget.files ?? [])];
    e.currentTarget.value = '';
    if (!chosen.length) return;
    libraryImport().then((m) => take(m, chosen)).catch((err) => console.error(err));
    onPicked?.();
  };
  const inputs = (
    <>
      <input ref={files} type="file" id={filesId} multiple hidden onChange={picked((m, chosen) => m.handleImportFiles(chosen, [], { reread }))} />
      <input ref={folder} type="file" id={folderId} hidden onChange={picked((m, chosen) => m.importPickedFolder(chosen, { reread }))} />
    </>
  );
  return { pickFiles, pickFolder, inputs };
}
