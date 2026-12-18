import { useCallback, useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { getWebSocketUrl } from './api';

type Handler = (message: any) => void;

export function useAuthenticatedSocket(userId: string | undefined, onMessage: Handler) {
  const handlerRef = useRef<Handler | undefined>(onMessage);
  const socketRef = useRef<WebSocket | null>(null);
  handlerRef.current = onMessage;

  const sendWsEvent = useCallback((event: string, payload: Record<string, unknown>) => {
    const socket = socketRef.current;
    if (socket?.readyState === WebSocket.OPEN) {
      socket.send(JSON.stringify({ event, payload }));
      return true;
    }
    return false;
  }, []);

  useEffect(() => {
    if (!userId) return;
    if (typeof getWebSocketUrl !== 'function') return;

    let stopped = false;
    let socket: WebSocket | null = null;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    let retry = 0;
    let connectionAttempt = 0;
    let appActive = AppState.currentState === 'active';

    const scheduleReconnect = () => {
      if (stopped || !appActive || reconnectTimer) return;
      const delay = Math.min(30_000, 1_000 * 2 ** Math.min(retry, 5));
      retry += 1;
      reconnectTimer = setTimeout(() => {
        reconnectTimer = null;
        connect();
      }, delay);
    };

    const connect = () => {
      if (stopped || !appActive || socket) return;
      const attempt = ++connectionAttempt;
      Promise.resolve()
        .then(() => getWebSocketUrl())
        .then(url => {
          if (stopped || !appActive || attempt !== connectionAttempt || !url) return;
          const current = new WebSocket(url);
          socket = current;
          socketRef.current = current;
          current.onopen = () => { retry = 0; };
          current.onmessage = event => {
            try {
              const parsed = typeof event.data === 'string' ? JSON.parse(event.data) : event.data;
              handlerRef.current?.(parsed);
            } catch { /* Ignore malformed frames. */ }
          };
          current.onerror = () => current.close();
          current.onclose = () => {
            if (socket === current) socket = null;
            if (socketRef.current === current) socketRef.current = null;
            scheduleReconnect();
          };
        })
        .catch(() => {
          if (attempt === connectionAttempt) scheduleReconnect();
        });
    };

    const appStateSubscription = AppState.addEventListener('change', state => {
      const wasActive = appActive;
      appActive = state === 'active';
      if (!appActive) {
        connectionAttempt += 1;
        if (reconnectTimer) clearTimeout(reconnectTimer);
        reconnectTimer = null;
        const current = socket;
        socket = null;
        if (socketRef.current === current) socketRef.current = null;
        if (current) {
          current.onopen = null;
          current.onmessage = null;
          current.onerror = null;
          current.onclose = null;
          current.close();
        }
      } else if (!wasActive) {
        retry = 0;
        connect();
      }
    });

    connect();
    return () => {
      stopped = true;
      appStateSubscription.remove();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      reconnectTimer = null;
      const current = socket;
      socket = null;
      if (socketRef.current === current) socketRef.current = null;
      if (current) {
        current.onopen = null;
        current.onmessage = null;
        current.onerror = null;
        current.onclose = null;
        current.close();
      }
    };
  }, [userId]);

  return sendWsEvent;
}