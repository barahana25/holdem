import { useCallback, useEffect, useState } from 'react';
import type { HandRecord, MatchRecord } from '../../engine/records';
import { loadAll } from '../../services/records';

/** 저장된 전체 기록을 불러온다. 화면이 열릴 때마다 새로 읽는다 */
export function useRecords() {
  const [data, setData] = useState<{ matches: MatchRecord[]; hands: HandRecord[] } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const reload = useCallback(() => {
    loadAll()
      .then((d) => {
        setData(d);
        setError(null);
      })
      .catch((e: unknown) => setError(String(e)));
  }, []);
  useEffect(reload, [reload]);
  return { data, error, reload };
}
