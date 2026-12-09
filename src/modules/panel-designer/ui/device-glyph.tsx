import { deviceFace, pageToSvg, type DrawnPage } from '../domain/drawing';
import type { DeviceFamily } from '../domain/catalog';
import type { PanelDevice } from '../domain/types';

/** Physical face shared with the PDF. Width is estimated. */
export function DeviceFace({
  family,
  tag,
  rating,
  poles,
}: {
  family: DeviceFamily;
  tag: string;
  rating: string;
  poles: number;
}) {
  const [curve, amps, residual] = rating.split(' ');
  const face = deviceFace({
    libraryItemId: family,
    tag,
    poles,
    rating: {
      amps: amps?.endsWith('A') ? Number(amps.replace('A', '')) : null,
      curve: curve && /^[A-Z]$/.test(curve) ? curve : null,
      residualMa: residual?.endsWith('mA') ? Number(residual.replace('mA', '')) : null,
      kiloAmps: null,
      description: '',
    },
  }, family);
  const page: DrawnPage = { width: face.width, height: face.height, marks: face.marks, hits: [] };
  return (
    <span
      className="block h-full w-full text-[var(--pf-text-primary)]"
      dangerouslySetInnerHTML={{ __html: pageToSvg(page).replace(`width="${face.width}"`, 'width="100%"').replace(`height="${face.height}"`, 'height="100%"') }}
    />
  );
}

export function DeviceFaceFor({ device }: { device: Pick<PanelDevice, 'libraryItemId' | 'poles' | 'rating' | 'tag'> }) {
  const face = deviceFace(device);
  return (
    <span
      className="block h-full w-full"
      dangerouslySetInnerHTML={{ __html: pageToSvg({ width: face.width, height: face.height, marks: face.marks, hits: [] }).replace(`width="${face.width}"`, 'width="100%"').replace(`height="${face.height}"`, 'height="100%"') }}
    />
  );
}
