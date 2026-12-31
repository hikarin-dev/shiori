// QrCode — words as a code a phone's camera reads: dark on white whatever the look, as cameras need it, with
// the quiet margin around it that they look for.
import { useMemo } from 'react';
import { encode } from 'uqr';

function QrCode({ text, ...props }: { text: string; id?: string }) {
  const { size, path } = useMemo(() => {
    const { size, data } = encode(text, { border: 4 });
    return { size, path: data.flatMap((row, y) => row.map((dark, x) => (dark ? `M${x} ${y}h1v1h-1z` : ''))).join('') };
  }, [text]);
  return (
    <svg data-slot="qr-code" viewBox={`0 0 ${size} ${size}`} shapeRendering="crispEdges" role="img" className="size-[168px] max-w-[168px]" {...props}>
      <rect width={size} height={size} rx={2} fill="#fff" />
      <path d={path} fill="#000" />
    </svg>
  );
}

export { QrCode };
