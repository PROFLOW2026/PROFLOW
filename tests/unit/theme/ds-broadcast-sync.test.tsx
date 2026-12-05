/** @vitest-environment jsdom */
import { act, useState } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, describe, expect, it } from 'vitest';
import { applyDsToDocument } from '@/shared/theme/ds/apply-ds-dom';
import { DsProvider } from '@/shared/theme/ds/ds-provider';
import { useDs } from '@/shared/theme/ds/ds-context';

function Probe() {
  const { ds, setDs } = useDs();
  const [label, setLabel] = useState(ds);
  return (
    <button
      type="button"
      onClick={() => {
        setDs('b');
        setLabel('b');
      }}
    >
      {label}
    </button>
  );
}

describe('ds broadcast', () => {
  let root: Root | null = null;
  afterEach(() => {
    act(() => root?.unmount());
    root = null;
    document.head.querySelector('link[data-pf-ds-sheet]')?.remove();
    document.documentElement.removeAttribute('data-pf-ds');
  });

  it('removes the stylesheet when the design is off', () => {
    document.head.innerHTML = '<link data-pf-ds-sheet href="/theme/ds/a.css" rel="stylesheet" />';
    applyDsToDocument('off');
    expect(document.documentElement.dataset.pfDs).toBe('off');
    expect(document.head.querySelector('link[data-pf-ds-sheet]')).toBeNull();
  });

  it('posts the new design on the ds channel without touching design cookies', () => {
    document.cookie = 'pf-ui-design=v9; path=/';
    const host = document.createElement('div');
    document.body.appendChild(host);
    const heard: Array<{ ds?: string }> = [];
    const original = BroadcastChannel.prototype.postMessage;
    BroadcastChannel.prototype.postMessage = function postMessage(this: BroadcastChannel, data: { ds?: string }) {
      heard.push(data);
      return original.call(this, data);
    };
    act(() => {
      root = createRoot(host);
      root.render(
        <DsProvider ds="off">
          <Probe />
        </DsProvider>,
      );
    });
    act(() => {
      host.querySelector('button')?.click();
    });
    expect(heard).toEqual([{ ds: 'b' }]);
    expect(document.documentElement.dataset.pfDs).toBe('b');
    expect(document.head.querySelector('link[data-pf-ds-sheet]')?.getAttribute('href')).toBe('/theme/ds/b.css');
    expect(document.cookie).toContain('pf-ui-design=v9');
    BroadcastChannel.prototype.postMessage = original;
  });
});
