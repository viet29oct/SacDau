import { useCallback, useEffect, useState } from 'react';
import { api } from '../../api/client';
import { useSocketEvent } from '../../api/socket';

// GET /stations và port:update đều công khai (contracts.md mục 1b), nên khách chưa đăng nhập
// cũng xem được trạng thái cổng thật trên trang chủ.
export default function useLiveStations() {
  const [stations, setStations] = useState([]);
  const [status, setStatus] = useState('loading'); // loading | ready | error
  const [updatedAt, setUpdatedAt] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get('/stations')
      .then((data) => {
        if (cancelled) return;
        setStations(data ?? []);
        setStatus('ready');
        setUpdatedAt(new Date());
      })
      .catch(() => !cancelled && setStatus('error'));
    return () => {
      cancelled = true;
    };
  }, []);

  const applyUpdate = useCallback(({ portId, status: portStatus, serviceStatus, powerKw, online }) => {
    setStations((list) =>
      list.map((s) =>
        s.ports?.some((p) => p.id === portId)
          ? { ...s, ports: s.ports.map((p) => (p.id === portId ? { ...p, status: portStatus, serviceStatus: serviceStatus ?? p.serviceStatus, powerKw, online } : p)) }
          : s,
      ),
    );
    setUpdatedAt(new Date());
  }, []);

  useSocketEvent('port:update', applyUpdate);

  return { stations, status, updatedAt };
}
