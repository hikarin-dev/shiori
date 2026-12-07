// Separator's specimens: the line inside a list and inside a menu, each in its own component at today's
// width (the lists and menus themselves are drawn by their own components).
import { Separator } from '@/components/ui/separator';
import { Listbox, ListboxOption, ListboxSeparator } from '@/components/ui/listbox';
import { MenuItemStill, MenuPanel } from '@/components/ui/menu';
import { Line, Section, Shape, tag } from './specimen';

export function SeparatorSpecimens() {
  return (
    <Section id="separator" title="Separator">
      <Shape id="separator" name="Separators" used="Between the search suggestions' groups (a listbox: decorative); before a folder menu's Delete (a menu: a separator).">
        <Line label="in a list" states={['rest']} render={(state) => (
          // 670px less the 10px scrollbar the search list shows there.
          <Listbox aria-label="Suggestions" className="w-[660px] max-w-full">
            <ListboxOption>Recent searches</ListboxOption>
            <ListboxSeparator {...tag('separator', 'list', state)} />
            <ListboxOption>Tags</ListboxOption>
          </Listbox>)} />
        <Line label="in a menu" states={['rest']} render={(state) => (
          <MenuPanel aria-label="Folder" className="w-[170px]">
            <MenuItemStill>Rescan</MenuItemStill>
            <Separator spacing="menu" {...tag('separator', 'menu', state)} />
            <MenuItemStill danger>Delete</MenuItemStill>
          </MenuPanel>)} />
      </Shape>
    </Section>
  );
}
