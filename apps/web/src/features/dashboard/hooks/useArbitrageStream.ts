import { useCallback, useEffect, useRef, useState } from 'react';
import type { OpportunityEvent } from '@arb/contracts';
import { apiClient, getAccessToken, refreshAccessSession } from '../../../shared/api/client.js';
import type { OpportunityUpdateMessage } from '../../../shared/api/types.js';

export type StreamStatus = 'live' | 'connecting' | 'disconnected';

const MAX_BACKOFF_MS = 16_000;

export function useArbitrageStream(enabled: boolean) {
  const [opportunities, setOpportunities] = useState<OpportunityEvent[]>([]);
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number>(Date.now());
  const [newIds, setNewIds] = useState<Set<string>>(new Set());

  const retryCountRef = useRef(0);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const eventSourceRef = useRef<EventSource | null>(null);

  const fetchSnapshotRest = useCallback(async () => {
    try {
      const res = await apiClient.listArbitrage();
      setOpportunities(res.items);
      setLastUpdatedMs(Date.now());
    } catch {
      // Handled by SSE or next manual refetch
    }
  }, []);

  useEffect(() => {
    if (!enabled) return;

    let cancelled = false;

    const cleanupSource = () => {
      if (reconnectTimerRef.current) {
        clearTimeout(reconnectTimerRef.current);
        reconnectTimerRef.current = null;
      }
      if (eventSourceRef.current) {
        eventSourceRef.current.close();
        eventSourceRef.current = null;
      }
    };

    const connect = async () => {
      if (cancelled) return;
      cleanupSource();
      setStatus('connecting');

      let token = getAccessToken();
      if (!token) {
        const refreshed = await refreshAccessSession();
        token = refreshed?.accessToken ?? null;
      }

      if (!token || cancelled) {
        setStatus('disconnected');
        return;
      }

      const source = new EventSource(apiClient.buildStreamUrl(token));
      eventSourceRef.current = source;

      source.addEventListener('snapshot', (event) => {
        if (cancelled) return;
        try {
          const items = JSON.parse((event as MessageEvent<string>).data) as OpportunityEvent[];
          setOpportunities(items);
          setLastUpdatedMs(Date.now());
          setStatus('live');
          retryCountRef.current = 0;
        } catch {
          // Ignore malformed snapshot
        }
      });

      source.addEventListener('update', (event) => {
        if (cancelled) return;
        try {
          const msg = JSON.parse((event as MessageEvent<string>).data) as OpportunityUpdateMessage;
          setOpportunities((prev) => {
            const byId = new Map(prev.map((item) => [item.id, item]));
            const fresh = new Set<string>();

            for (const removed of msg.removedIds) {
              byId.delete(removed);
            }
            for (const opp of msg.opportunities) {
              if (!byId.has(opp.id)) {
                fresh.add(opp.id);
              }
              byId.set(opp.id, opp);
            }
            if (fresh.size > 0) {
              setNewIds(fresh);
            }
            return Array.from(byId.values());
          });
          setLastUpdatedMs(msg.updatedAtMs || Date.now());
          setStatus('live');
        } catch {
          // Ignore malformed update
        }
      });

      source.addEventListener('auth-expired', () => {
        if (cancelled) return;
        source.close();
        eventSourceRef.current = null;
        void refreshAccessSession().then(() => {
          if (!cancelled) {
            void connect();
          }
        });
      });

      source.onerror = () => {
        if (cancelled) return;
        source.close();
        eventSourceRef.current = null;
        setStatus('disconnected');
        const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** retryCountRef.current);
        retryCountRef.current += 1;
        reconnectTimerRef.current = setTimeout(() => {
          void connect();
        }, delay);
      };
    };

    void connect();

    return () => {
      cancelled = true;
      cleanupSource();
    };
  }, [enabled]);

  return {
    opportunities,
    status,
    lastUpdatedMs,
    newIds,
    refetch: fetchSnapshotRest,
  };
}
