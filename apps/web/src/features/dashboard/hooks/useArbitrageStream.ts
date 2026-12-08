import { startTransition, useCallback, useEffect, useRef, useState } from 'react';
import type { OpportunityEvent } from '@arb/contracts';
import { apiClient, getAccessToken, refreshAccessSession } from '../../../shared/api/client.js';
import type { OpportunityUpdateMessage } from '../../../shared/api/types.js';

export type StreamStatus = 'live' | 'connecting' | 'disconnected';

const MAX_BACKOFF_MS = 16_000;
const FLUSH_INTERVAL_MS = 300;
const NEW_ID_TTL_MS = 4_000;

export function useArbitrageStream(enabled: boolean) {
  const [opportunities, setOpportunities] = useState<OpportunityEvent[]>([]);
  const [status, setStatus] = useState<StreamStatus>('connecting');
  const [lastUpdatedMs, setLastUpdatedMs] = useState<number | null>(null);
  const [newIds, setNewIds] = useState<Set<string>>(new Set());

  const enabledRef = useRef(enabled);
  enabledRef.current = enabled;

  const opportunitiesRef = useRef<OpportunityEvent[]>([]);
  const retryCountRef = useRef(0);
  const connectionGenRef = useRef(0);
  const sseSeqRef = useRef(0);
  const abortControllerRef = useRef<AbortController | null>(null);
  const reconnectTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const flushTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pendingUpdatesRef = useRef<OpportunityUpdateMessage[]>([]);
  const expiryTimersRef = useRef<Map<string, ReturnType<typeof setTimeout>>>(new Map());

  const clearExpiryTimers = useCallback(() => {
    for (const timer of expiryTimersRef.current.values()) {
      clearTimeout(timer);
    }
    expiryTimersRef.current.clear();
  }, []);

  const cleanupSource = useCallback(() => {
    if (reconnectTimerRef.current) {
      clearTimeout(reconnectTimerRef.current);
      reconnectTimerRef.current = null;
    }
    if (flushTimerRef.current) {
      clearTimeout(flushTimerRef.current);
      flushTimerRef.current = null;
    }
    pendingUpdatesRef.current = [];
    if (abortControllerRef.current) {
      abortControllerRef.current.abort();
      abortControllerRef.current = null;
    }
  }, []);

  const markNewIds = useCallback((ids: string[]) => {
    if (ids.length === 0) return;
    setNewIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        next.add(id);
      }
      return next;
    });
    for (const id of ids) {
      const existing = expiryTimersRef.current.get(id);
      if (existing) {
        clearTimeout(existing);
      }
      const timer = setTimeout(() => {
        expiryTimersRef.current.delete(id);
        setNewIds((prev) => {
          if (!prev.has(id)) return prev;
          const next = new Set(prev);
          next.delete(id);
          return next;
        });
      }, NEW_ID_TTL_MS);
      expiryTimersRef.current.set(id, timer);
    }
  }, []);

  const flushPendingUpdates = useCallback(() => {
    flushTimerRef.current = null;
    const batch = pendingUpdatesRef.current.splice(0);
    if (batch.length === 0) return;

    const byId = new Map(opportunitiesRef.current.map((item) => [item.id, item]));
    const freshIds: string[] = [];
    let latestUpdatedAtMs = 0;
    let changed = false;

    for (const msg of batch) {
      for (const removed of msg.removedIds ?? []) {
        if (byId.delete(removed)) {
          changed = true;
        }
      }
      for (const opp of msg.opportunities ?? []) {
        if (!byId.has(opp.id)) {
          freshIds.push(opp.id);
        }
        byId.set(opp.id, opp);
        changed = true;
      }
      if (msg.updatedAtMs && msg.updatedAtMs > latestUpdatedAtMs) {
        latestUpdatedAtMs = msg.updatedAtMs;
      }
    }

    const survivingFreshIds = freshIds.filter((id) => byId.has(id));
    const nextList = changed ? Array.from(byId.values()) : opportunitiesRef.current;
    if (changed) {
      opportunitiesRef.current = nextList;
    }

    startTransition(() => {
      if (changed) {
        setOpportunities(nextList);
      }
      markNewIds(survivingFreshIds);
      setLastUpdatedMs(latestUpdatedAtMs || Date.now());
      setStatus('live');
    });
  }, [markNewIds]);

  const fetchSnapshotRest = useCallback(async () => {
    if (!enabledRef.current) return;
    const startSeq = sseSeqRef.current;
    try {
      const res = await apiClient.listArbitrage();
      if (!enabledRef.current || sseSeqRef.current !== startSeq) {
        return;
      }
      if (flushTimerRef.current) {
        clearTimeout(flushTimerRef.current);
        flushTimerRef.current = null;
      }
      pendingUpdatesRef.current = [];
      opportunitiesRef.current = res.items;
      setOpportunities(res.items);
      setLastUpdatedMs(Date.now());
    } catch {
      // Handled by SSE or next manual refetch
    }
  }, []);

  const connect = useCallback(async () => {
    if (!enabledRef.current) return;

    const gen = ++connectionGenRef.current;
    cleanupSource();

    const controller = new AbortController();
    abortControllerRef.current = controller;
    setStatus('connecting');

    const scheduleBackoff = () => {
      if (gen !== connectionGenRef.current || !enabledRef.current) return;
      setStatus('disconnected');
      const delay = Math.min(MAX_BACKOFF_MS, 1000 * 2 ** retryCountRef.current);
      retryCountRef.current += 1;
      reconnectTimerRef.current = setTimeout(() => {
        reconnectTimerRef.current = null;
        if (gen === connectionGenRef.current && enabledRef.current) {
          void connect();
        }
      }, delay);
    };

    const handleAuthExpired = async () => {
      const refreshed = await refreshAccessSession();
      if (gen !== connectionGenRef.current || !enabledRef.current) return;
      if (refreshed?.accessToken) {
        retryCountRef.current = 0;
        void connect();
        return;
      }
      if (!getAccessToken()) {
        setStatus('disconnected');
        return;
      }
      scheduleBackoff();
    };

    let token = getAccessToken();
    if (!token) {
      const refreshed = await refreshAccessSession();
      if (gen !== connectionGenRef.current || controller.signal.aborted) return;
      token = refreshed?.accessToken ?? null;
    }

    if (!token) {
      setStatus('disconnected');
      return;
    }

    try {
      const response = await fetch(apiClient.getStreamUrl(), {
        headers: {
          Authorization: `Bearer ${token}`,
          Accept: 'text/event-stream',
        },
        credentials: 'include',
        signal: controller.signal,
      });

      if (gen !== connectionGenRef.current || controller.signal.aborted) return;

      if (response.status === 401) {
        await handleAuthExpired();
        return;
      }

      if (!response.ok || !response.body) {
        scheduleBackoff();
        return;
      }

      const reader = response.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let eventType = '';
      let dataLines: string[] = [];
      let authExpiredTriggered = false;

      const dispatchEvent = (type: string, data: string) => {
        if (gen !== connectionGenRef.current || controller.signal.aborted) return;

        if (type === 'auth-expired') {
          authExpiredTriggered = true;
          controller.abort();
          return;
        }

        if (type === 'snapshot') {
          try {
            const items = JSON.parse(data) as OpportunityEvent[];
            sseSeqRef.current += 1;
            if (flushTimerRef.current) {
              clearTimeout(flushTimerRef.current);
              flushTimerRef.current = null;
            }
            pendingUpdatesRef.current = [];
            opportunitiesRef.current = items;
            setOpportunities(items);
            setLastUpdatedMs(Date.now());
            setStatus('live');
            retryCountRef.current = 0;
          } catch {
            // Ignore malformed snapshot
          }
          return;
        }

        if (type === 'update') {
          try {
            const msg = JSON.parse(data) as OpportunityUpdateMessage;
            sseSeqRef.current += 1;
            pendingUpdatesRef.current.push(msg);
            if (!flushTimerRef.current) {
              flushTimerRef.current = setTimeout(flushPendingUpdates, FLUSH_INTERVAL_MS);
            }
          } catch {
            // Ignore malformed update
          }
        }
      };

      try {
        while (true) {
          const { done, value } = await reader.read();
          if (done) break;
          if (gen !== connectionGenRef.current || controller.signal.aborted) break;

          buffer += decoder.decode(value, { stream: true });
          const lines = buffer.split(/\r?\n/);
          buffer = lines.pop() ?? '';

          for (const line of lines) {
            if (line === '') {
              if (dataLines.length > 0 || eventType) {
                dispatchEvent(eventType || 'message', dataLines.join('\n'));
                eventType = '';
                dataLines = [];
                if (authExpiredTriggered) break;
              }
              continue;
            }

            if (line.startsWith(':')) {
              continue;
            }

            const colonIdx = line.indexOf(':');
            const field = colonIdx === -1 ? line : line.slice(0, colonIdx);
            let val = colonIdx === -1 ? '' : line.slice(colonIdx + 1);
            if (val.startsWith(' ')) val = val.slice(1);

            if (field === 'event') {
              eventType = val;
            } else if (field === 'data') {
              dataLines.push(val);
            }
          }

          if (authExpiredTriggered) break;
        }
      } finally {
        reader.releaseLock();
      }

      if (authExpiredTriggered) {
        await handleAuthExpired();
        return;
      }

      if (gen === connectionGenRef.current && !controller.signal.aborted && enabledRef.current) {
        scheduleBackoff();
      }
    } catch {
      if (controller.signal.aborted || gen !== connectionGenRef.current || !enabledRef.current) {
        return;
      }
      if (!getAccessToken()) {
        await handleAuthExpired();
        return;
      }
      scheduleBackoff();
    }
  }, [cleanupSource, flushPendingUpdates]);

  const reconnect = useCallback(() => {
    retryCountRef.current = 0;
    void connect();
  }, [connect]);

  useEffect(() => {
    if (!enabled) {
      connectionGenRef.current += 1;
      cleanupSource();
      clearExpiryTimers();
      return;
    }

    void connect();

    return () => {
      connectionGenRef.current += 1;
      cleanupSource();
      clearExpiryTimers();
    };
  }, [enabled, connect, cleanupSource, clearExpiryTimers]);

  return {
    opportunities,
    status,
    lastUpdatedMs,
    newIds,
    refetch: fetchSnapshotRest,
    reconnect,
  };
}
