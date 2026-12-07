// import-menu.tsx — Import's choice, wherever the library offers Import (its header, its welcome): files
// or a folder, since a browser's picker takes one kind or the other. `trigger` is the button it opens
// from (Base UI's render), `children` what that button shows.
import type { ReactElement, ReactNode } from 'react';
import { File as FileIcon, Folder } from 'lucide-react';
import { Menu, MenuContent, MenuItem, MenuTrigger } from '@/components/ui/menu';
import type { Translate } from '@/lib/i18n';

type Props = {
  t: Translate;
  trigger: ReactElement;
  children: ReactNode;
  align?: 'start' | 'center' | 'end';
  onFiles: () => void;
  onFolder: () => void;
};

export function ImportMenu({ t, trigger, children, align = 'center', onFiles, onFolder }: Props) {
  return (
    <Menu>
      <MenuTrigger render={trigger}>{children}</MenuTrigger>
      <MenuContent align={align} className="import-menu min-w-[160px]">
        <MenuItem icon={<FileIcon className="size-[14px]" />} onClick={onFiles}>{t('lib.import_files')}</MenuItem>
        <MenuItem icon={<Folder className="size-[14px]" />} onClick={onFolder}>{t('lib.import_folder')}</MenuItem>
      </MenuContent>
    </Menu>
  );
}
