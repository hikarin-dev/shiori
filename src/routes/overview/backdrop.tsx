// backdrop.tsx — a gallery's cover blurred behind the top of the page (./gallery.css .ov-backdrop): the overview's
// hero and Browse's item view draw it. Under a floating bar it reaches the window's top, and the band the bar stands
// in is the page's own (.ov-band, themes.css): the page's ground, with the same picture over it where the page has it
// as it scrolls. html[data-backdrop] says the page draws that band, so the bar draws no fade of its own.
import { useLayoutEffect } from 'react';

export function Backdrop({ src, id }: { src: string | null | undefined; id?: string }) {
  useLayoutEffect(() => {
    const { dataset } = document.documentElement;
    dataset.backdrop = '';
    return () => { delete dataset.backdrop; };
  }, []);
  const image = src ? { backgroundImage: `url("${src}")` } : undefined;
  return (
    <>
      <div className="ov-backdrop" id={id} aria-hidden="true" style={image} />
      <div className="ov-band" aria-hidden="true"><div className="ov-backdrop" style={image} /></div>
    </>
  );
}
