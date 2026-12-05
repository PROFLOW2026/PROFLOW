'use client';

import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { applyDsToDocument } from './apply-ds-dom';
import { writeClientDsCookie } from './cookie';
import { DsPreferenceContext } from './ds-context';
import { DS_CHANNEL_NAME, type DsPreference } from './resolve';

export function DsProvider({
  ds: serverDs,
  children,
}: {
  ds: DsPreference;
  children: ReactNode;
}) {
  const [ds, setDsState] = useState<DsPreference>(serverDs);
  const [seenServerDs, setSeenServerDs] = useState(serverDs);
  if (serverDs !== seenServerDs) {
    setSeenServerDs(serverDs);
    setDsState(serverDs);
  }

  useEffect(() => {
    applyDsToDocument(ds);
  }, [ds]);

  useEffect(() => {
    let channel: BroadcastChannel | null = null;
    try {
      channel = new BroadcastChannel(DS_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<{ ds?: DsPreference }>) => {
        const next = event.data?.ds;
        if (next !== 'off' && next !== 'a' && next !== 'b' && next !== 'c') return;
        setDsState(next);
        writeClientDsCookie(next);
        applyDsToDocument(next);
      };
    } catch {
      channel = null;
    }
    return () => channel?.close();
  }, []);

  const setDs = useCallback((next: DsPreference) => {
    setDsState(next);
    writeClientDsCookie(next);
    applyDsToDocument(next);
    try {
      const channel = new BroadcastChannel(DS_CHANNEL_NAME);
      channel.postMessage({ ds: next });
      channel.close();
    } catch {
      /* ignore */
    }
  }, []);

  const value = useMemo(() => ({ ds, setDs }), [ds, setDs]);
  return <DsPreferenceContext.Provider value={value}>{children}</DsPreferenceContext.Provider>;
}
