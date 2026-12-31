import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate } from 'react-router-dom';
import { cancelBooking, createBooking, FALLBACK_CONFIG, findActiveHold, getConfigOrDefault, getMyBookings, nextPriceChange } from '../api/charging';
import { api } from '../api/client';
import { useSocketEvent, useSocketResync } from '../api/socket';
import { useAuth } from '../context/AuthContext';
import Mascot from '../components/mascot/Mascot';
import StationMap from '../components/stations/StationMap';
import { freeCount, getStationTone, isReserved, portState } from '../utils/portState';
import '../styles/stations.css';

// Công thức haversine, đủ chính xác cho vài chục km
function distanceKm(a, b) {
  const rad = (deg) => (deg * Math.PI) / 180;
  const dLat = rad(b.lat - a.lat);
  const dLng = rad(b.lng - a.lng);
  const h =
    Math.sin(dLat / 2) ** 2 +
    Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dLng / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(h));
}

const formatKm = (km) => `${km.toLocaleString('vi-VN', { maximumFractionDigits: 1 })} km`;

// Vùng trống xuất từ plugin QGIS (gis/data/vung_trong.geojson, issue #28), chép vào frontend/public/
const GAPS_URL = `${import.meta.env.BASE_URL}vung_trong.geojson`;

// Link chỉ đường Google Maps; có vị trí thì gắn điểm đi, không thì Google tự lấy vị trí máy
function directionsUrl(dest, origin) {
  const url = `https://www.google.com/maps/dir/?api=1&destination=${dest.lat},${dest.lng}`;
  return origin ? `${url}&origin=${origin.lat},${origin.lng}` : url;
}

function disabledReason(port) {
  if (port.serviceStatus === 'maintenance') return 'Đang tạm ngưng bảo trì';
  if (!port.online) return 'Thiết bị đang mất kết nối';
  if (port.status === 'fault') return 'Thiết bị đang báo lỗi';
  return 'Tạm thời không sạc được';
}

const SNAP_ORDER = ['low', 'half', 'full'];

// Giờ Việt Nam dù máy đặt múi giờ khác
const vnTime = new Intl.DateTimeFormat('en-GB', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });
const hhmm = (t) => vnTime.format(new Date(t));

export default function StationsPage() {
  const { user } = useAuth();
  const isDriver = user?.role === 'driver';
  const isAdmin = user?.role === 'admin';

  const [stations, setStations] = useState(null);
  // Mốc dữ liệu mới nhất: lúc tải danh sách, và lúc nhận port:update gần nhất (để biết có đang "Live" thật không)
  const [loadedAt, setLoadedAt] = useState(null);
  const [lastLiveAt, setLastLiveAt] = useState(null);
  const [clockNow, setClockNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setClockNow(Date.now()), 10000);
    return () => clearInterval(t);
  }, []);

  // Trạm đang xem nằm trong history state, không trên URL, để nút Back của trình duyệt về danh sách
  const location = useLocation();
  const navigate = useNavigate();
  const selectedId = location.state?.stationId ?? null;
  const [error, setError] = useState('');
  const [detailError, setDetailError] = useState('');

  // Lượt giữ trụ của tài xế. null là chưa biết: không khoá nút, vì có thể chính
  // mình đang giữ cổng đó, server vẫn chặn khi bấm
  const [myBookings, setMyBookings] = useState(null);
  const [holdMinutes, setHoldMinutes] = useState(FALLBACK_CONFIG.holdMinutes);
  const [holdBusy, setHoldBusy] = useState(false);
  const [holdError, setHoldError] = useState(null);
  const loadMyBookings = useCallback(() => {
    if (isDriver) getMyBookings().then(setMyBookings).catch(() => {});
  }, [isDriver]);
  useEffect(() => {
    loadMyBookings();
  }, [loadMyBookings]);
  const myHold = findActiveHold(myBookings ?? [], clockNow);

  const [tab, setTab] = useState('all'); // 'free' | 'near' | 'all'
  const [powerPick, setPowerPick] = useState(0); // kW tối thiểu, 0 là mọi công suất

  const [here, setHere] = useState(null);
  const [locating, setLocating] = useState(false);
  const [locateError, setLocateError] = useState('');

  const [showGaps, setShowGaps] = useState(false);
  const [gaps, setGaps] = useState(null);
  const [gapsError, setGapsError] = useState('');

  // Lớp vùng trống chỉ cho admin, tải lần đầu bật để tài xế không phải tải file
  useEffect(() => {
    if (!isAdmin || !showGaps || gaps) return undefined;
    let cancelled = false;
    setGapsError('');
    fetch(GAPS_URL)
      .then((res) => {
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        return res.json();
      })
      .then((data) => {
        if (!cancelled) setGaps(data);
      })
      .catch(() => {
        if (cancelled) return;
        setGapsError('Không tải được lớp vùng trống.');
        setShowGaps(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isAdmin, showGaps, gaps]);

  const [sheetSnap, setSheetSnap] = useState('half'); // 'low' | 'half' | 'full'
  const panelRef = useRef(null);
  const panelBodyRef = useRef(null);
  // Nút "Hỏi trợ lý" đứng ngay trên khối chú thích góc trái dưới: đo chiều cao khối đó để đặt nút (khối có thể xuống dòng hoặc có thêm chip)
  const shellRef = useRef(null);
  const mapBottomRef = useRef(null);
  useEffect(() => {
    const box = mapBottomRef.current;
    const shell = shellRef.current;
    if (!box || !shell || typeof ResizeObserver === 'undefined') return undefined;
    const ro = new ResizeObserver(() => (shell.closest('.app') ?? shell).style.setProperty('--st-mb-h', `${box.offsetHeight}px`));
    ro.observe(box);
    return () => ro.disconnect();
  }, []);
  const dragStartYRef = useRef(null);

  const loadStations = useCallback(() => {
    setError('');
    setStations(null);
    api
      .get('/stations')
      .then((list) => {
        setStations(Array.isArray(list) ? list : []);
        setLoadedAt(Date.now());
      })
      .catch((err) => {
        setStations([]);
        setError(err.message || 'Không tải được danh sách trạm.');
      });
  }, []);

  useEffect(() => {
    loadStations();
  }, [loadStations]);

  useEffect(() => {
    getConfigOrDefault().then((c) => setHoldMinutes(c.holdMinutes));
  }, []);

  // Tải lại ngầm: không đặt stations về null, lỗi thì giữ danh sách cũ
  const refreshStations = useCallback(() => {
    api
      .get('/stations')
      .then((list) => {
        if (!Array.isArray(list)) return;
        setStations(list);
        setLoadedAt(Date.now());
        setError('');
      })
      .catch(() => {});
  }, []);

  useSocketResync(() => {
    refreshStations();
    loadMyBookings();
  });

  // Trang mở qua mốc đổi giá thì tải lại giá. Cộng 5 giây phòng đồng hồ máy chạy nhanh hơn server.
  const nextPriceAt = nextPriceChange(stations?.flatMap((st) => st.ports ?? []) ?? []);
  useEffect(() => {
    if (!nextPriceAt) return undefined;
    const t = setTimeout(refreshStations, Math.max(0, nextPriceAt - Date.now()) + 5000);
    return () => clearTimeout(t);
  }, [nextPriceAt, loadedAt, refreshStations]);

  // port:update: cập nhật cổng trong danh sách, kéo theo bản đồ và chi tiết trạm
  const applyUpdate = useCallback(({ portId, status, online, powerKw, serviceStatus }) => {
    const patch = (ports) =>
      ports?.map((p) =>
        p.id === portId
          ? {
              ...p,
              status,
              online,
              ...(powerKw !== undefined ? { powerKw } : {}),
              ...(serviceStatus !== undefined ? { serviceStatus } : {}),
            }
          : p,
      );
    setStations((list) => list?.map((st) => ({ ...st, ports: patch(st.ports) })));
    setLastLiveAt(Date.now());
  }, []);
  useSocketEvent('port:update', applyUpdate);

  const setReserved = (portId, reservedUntil) =>
    setStations((list) => list?.map((st) => ({
      ...st, ports: st.ports?.map((p) => (p.id === portId ? { ...p, reservedUntil } : p)),
    })));
  // Sự kiện công khai không nói ai giữ: tải lại lượt của mình để biết có phải mình không
  useSocketEvent('port:hold', ({ portId, reservedUntil }) => {
    setReserved(portId, reservedUntil);
    loadMyBookings();
  });

  // Mỗi cổng gửi heartbeat ≤ 10 giây/lần (contracts.md mục 1a) và backend đẩy port:update theo từng bản tin,
  // nên 30 giây không nhận được gì là đã mất kết nối trực tiếp
  const isLive = lastLiveAt !== null && clockNow - lastLiveAt < 30000;
  const freshAt = lastLiveAt ?? loadedAt;

  const selected = useMemo(
    () => stations?.find((s) => s.id === selectedId) ?? null,
    [stations, selectedId],
  );

  function openStation(id) {
    // Đang xem trạm khác thì thay bước hiện tại, để Back một lần luôn là về danh sách
    navigate('/stations', { state: { stationId: id }, replace: selectedId !== null });
  }

  const shownId = useRef(selectedId);
  // Theo location.key: chạm lại đúng ghim đang chọn vẫn phải mở tấm kéo và lấy trạng thái mới
  useEffect(() => {
    const before = shownId.current;
    shownId.current = selectedId;
    setDetailError('');
    setHoldError(null);
    const body = panelBodyRef.current;
    if (body) body.scrollTop = 0;

    // Nút vừa bấm đã biến mất cùng khung cũ, không đưa focus vào khung mới thì nó rơi về đầu trang.
    // preventScroll vì trình duyệt cuộn cả .st-shell khi tấm kéo đang nằm lệch xuống dưới màn hình
    if (before !== selectedId) {
      const row = selectedId === null && body?.querySelector(`[data-station="${before}"]`);
      if (row) body.scrollTop = row.offsetTop - body.offsetTop - 12;
      (row || panelRef.current)?.focus({ preventScroll: true });
    }

    if (selectedId === null) {
      setSheetSnap((prev) => (prev === 'full' ? 'half' : prev));
      return undefined;
    }
    setSheetSnap((prev) => (prev === 'low' ? 'half' : prev));
    let cancelled = false;
    api
      .get(`/stations/${selectedId}`)
      .then((fresh) => {
        if (fresh) setStations((list) => list?.map((s) => (s.id === selectedId ? fresh : s)) ?? list);
      })
      .catch((err) => {
        if (!cancelled) setDetailError(err.message || 'Không làm mới được trạng thái trạm.');
      });
    return () => {
      cancelled = true;
    };
  }, [location.key, selectedId]);

  async function holdPort(port) {
    setHoldBusy(true);
    setHoldError(null);
    try {
      const booking = await createBooking(port.id);
      setMyBookings((list) => [booking, ...(list ?? [])]);
      setReserved(port.id, booking.endTime);
    } catch (err) {
      setHoldError(err);
      refreshStations();
    } finally {
      setHoldBusy(false);
    }
  }

  async function releaseHold() {
    setHoldBusy(true);
    setHoldError(null);
    try {
      const booking = await cancelBooking(myHold.id);
      setMyBookings((list) => (list ?? []).map((b) => (b.id === booking.id ? booking : b)));
      setReserved(booking.portId, null);
    } catch (err) {
      setHoldError(err);
      loadMyBookings();
    } finally {
      setHoldBusy(false);
    }
  }

  function locate() {
    if (!navigator.geolocation) {
      setLocateError('Trình duyệt không hỗ trợ lấy vị trí.');
      return;
    }
    setLocating(true);
    setLocateError('');
    navigator.geolocation.getCurrentPosition(
      (pos) => {
        setHere({ lat: pos.coords.latitude, lng: pos.coords.longitude });
        setLocating(false);
      },
      () => {
        setLocateError('Chưa lấy được vị trí. Hãy cấp quyền truy cập vị trí rồi thử lại.');
        setLocating(false);
      },
      { enableHighAccuracy: false, timeout: 10000 },
    );
  }

  function handleTabClick(nextTab) {
    setTab(nextTab);
    if (nextTab === 'near' && !here && !locating) {
      locate();
    }
  }

  function resetFilters() {
    setTab('all');
    setPowerPick(0);
  }

  const powerLevels = useMemo(() => {
    const all = (stations ?? []).flatMap((st) => st.ports ?? []).map((p) => p.maxPowerKw).filter(Boolean);
    return [...new Set(all)].sort((a, b) => a - b);
  }, [stations]);
  // Mức đang chọn có thể biến mất khi danh sách tải lại (admin đổi công suất cổng)
  const minPowerKw = powerLevels.includes(powerPick) ? powerPick : 0;

  const enriched = useMemo(() => {
    if (!stations) return [];
    return stations.map((station, idx) => {
      // Chỉ giữ cổng đủ công suất, để số cổng trống và màu ghim cũng tính theo bộ lọc
      const st = minPowerKw
        ? { ...station, ports: station.ports?.filter((p) => p.maxPowerKw >= minPowerKw) }
        : station;
      const free = freeCount(st);
      const total = st.ports?.length ?? 0;
      const tone = getStationTone(st, freeCount);
      const distance = here && st.location ? distanceKm(here, st.location) : null;
      return {
        ...st,
        _idx: idx,
        free,
        total,
        tone,
        distance,
      };
    });
  }, [stations, here, minPowerKw]);

  const visible = useMemo(() => {
    const filtered = enriched.filter((st) => (tab === 'free' ? st.free > 0 : !minPowerKw || st.total > 0));

    return [...filtered].sort((a, b) => {
      if (tab === 'near' && here) {
        const da = a.distance ?? Number.POSITIVE_INFINITY;
        const db = b.distance ?? Number.POSITIVE_INFINITY;
        if (da !== db) return da - db;
      }
      const rank = (s) => (s.tone === 'free' ? 0 : s.tone === 'busy' ? 1 : 2);
      const rDiff = rank(a) - rank(b);
      if (rDiff !== 0) return rDiff;
      if (here && a.distance !== null && b.distance !== null && a.distance !== b.distance) {
        return a.distance - b.distance;
      }
      return a._idx - b._idx;
    });
  }, [enriched, tab, here]);

  // Kéo tấm đáy trên điện thoại
  function handleHandlePointerDown(e) {
    dragStartYRef.current = e.clientY;
    try {
      e.currentTarget.setPointerCapture?.(e.pointerId);
    } catch {
      /* bỏ qua nếu sự kiện tổng hợp không có pointerId hoạt động */
    }
  }

  function handleHandlePointerUp(e) {
    if (dragStartYRef.current === null) return;
    const delta = e.clientY - dragStartYRef.current;
    dragStartYRef.current = null;
    const idx = SNAP_ORDER.indexOf(sheetSnap);
    if (delta < -32) {
      setSheetSnap(SNAP_ORDER[Math.min(SNAP_ORDER.length - 1, idx + 1)]);
    } else if (delta > 32) {
      setSheetSnap(SNAP_ORDER[Math.max(0, idx - 1)]);
    } else {
      setSheetSnap(SNAP_ORDER[(idx + 1) % SNAP_ORDER.length]);
    }
  }

  const isLoading = stations === null;
  const hasActiveFilter = tab !== 'all' || minPowerKw > 0;
  const selectedFree = selected ? freeCount(selected) : 0;
  const selectedTotal = selected?.ports?.length ?? 0;
  const selectedStationMeta = selected ? enriched.find((s) => s.id === selected.id) : null;

  return (
    <div ref={shellRef} className="st-shell">
      {isLoading ? (
        <div className="st-map-skel keep-motion" aria-hidden="true" />
      ) : (
        <StationMap
          variant="stations"
          stations={visible}
          freeCount={freeCount}
          selectedId={selectedId}
          onSelect={openStation}
          userLocation={here}
          layoutNonce={sheetSnap}
          gaps={isAdmin && showGaps ? gaps : null}
        />
      )}

      {/* Nút định vị nổi góc trên trái */}
      <div className="st-map-top">
        <button
          type="button"
          className={`st-locate keep-motion${here ? ' is-ready' : ''}`}
          disabled={locating}
          aria-busy={locating || undefined}
          onClick={locate}
        >
          <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true">
            <circle cx="12" cy="12" r="7" />
            <circle cx="12" cy="12" r="2.2" fill="currentColor" stroke="none" />
            <path d="M12 2v3M12 19v3M2 12h3M19 12h3" strokeLinecap="round" />
          </svg>
          <span>{locating ? 'Đang định vị…' : here ? 'Đã định vị' : 'Vị trí của tôi'}</span>
        </button>

        {isAdmin && (
          <button
            type="button"
            className={`st-locate keep-motion${showGaps ? ' is-ready' : ''}`}
            aria-pressed={showGaps}
            onClick={() => setShowGaps((on) => !on)}
          >
            <i className="st-dot st-dot--gap" aria-hidden="true" />
            <span>{showGaps ? 'Ẩn vùng trống' : 'Hiện vùng trống'}</span>
          </button>
        )}

        {gapsError && (
          <div className="st-toast" role="alert">
            <span>{gapsError}</span>
            <button
              type="button"
              className="st-toast__close"
              aria-label="Đóng thông báo vùng trống"
              onClick={() => setGapsError('')}
            >
              ×
            </button>
          </div>
        )}

        {locateError && (
          <div className="st-toast" role="alert">
            <span>{locateError}</span>
            <button
              type="button"
              className="st-toast__close"
              aria-label="Đóng thông báo vị trí"
              onClick={() => setLocateError('')}
            >
              ×
            </button>
          </div>
        )}
      </div>

      {/* Góc dưới trái: chú thích màu */}
      <div ref={mapBottomRef} className="st-map-bottom">
        <div className="st-legend" aria-label="Chú thích trạng thái trạm">
          <span className="st-legend__item">
            <i className="st-dot st-dot--free" aria-hidden="true" />
            Còn trống
          </span>
          <span className="st-legend__item">
            <i className="st-dot st-dot--busy" aria-hidden="true" />
            Đang bận
          </span>
          <span className="st-legend__item">
            <i className="st-dot st-dot--off" aria-hidden="true" />
            Ngừng / mất kết nối
          </span>
          {isAdmin && showGaps && gaps && (
            <span className="st-legend__item">
              <i className="st-dot st-dot--gap" aria-hidden="true" />
              Vùng trống
            </span>
          )}
        </div>
      </div>

      {/* Panel nổi bên phải (máy tính) / tấm kéo 3 nấc (điện thoại) */}
      <aside
        ref={panelRef}
        tabIndex={-1}
        className={`st-panel st-panel--${sheetSnap} keep-motion`}
        aria-label={selected ? `Chi tiết ${selected.name}` : 'Danh sách trạm sạc'}
      >
        <button
          type="button"
          className="st-sheet-handle"
          aria-label="Kéo hoặc chạm để đổi độ cao bảng danh sách"
          onPointerDown={handleHandlePointerDown}
          onPointerUp={handleHandlePointerUp}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              const idx = SNAP_ORDER.indexOf(sheetSnap);
              setSheetSnap(SNAP_ORDER[(idx + 1) % SNAP_ORDER.length]);
            }
          }}
        >
          <span className="st-sheet-handle__bar" aria-hidden="true" />
        </button>

        {isLoading ? (
          <div className="st-panel__body" role="status" aria-label="Đang tải danh sách trạm">
            <div className="st-skel st-skel--head keep-motion" />
            <div className="st-skel st-skel--tabs keep-motion" />
            <div className="st-skel-list">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="st-skel st-skel--row keep-motion" />
              ))}
            </div>
          </div>
        ) : error && stations.length === 0 ? (
          <div className="st-panel__body">
            <div className="st-empty" role="alert">
              <Mascot pose="oops" size={112} flush />
              <h1 className="st-panel__title">Tìm trạm sạc</h1>
              <p className="st-empty__msg">{error}</p>
              <button type="button" className="btn btn--primary keep-motion" onClick={loadStations}>
                Thử lại
              </button>
            </div>
          </div>
        ) : selected ? (
          <div ref={panelBodyRef} className="st-panel__body st-step-view keep-motion">
            <div className="st-detail-head">
              <div className="st-detail-nav">
                <button type="button" className="st-back keep-motion" onClick={() => navigate(-1)}>
                  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2.2" aria-hidden="true">
                    <path d="M15 18l-6-6 6-6" strokeLinecap="round" strokeLinejoin="round" />
                  </svg>
                  <span>Danh sách</span>
                </button>
              </div>

              <div className="st-detail-title">
                <h1 className="st-panel__title">{selected.name}</h1>
                <div className="st-detail-meta">
                  <span
                    className={`st-pill num st-pill--${
                      selectedFree > 0 ? 'free' : getStationTone(selected, freeCount)
                    }`}
                  >
                    <i
                      className={`st-dot st-dot--${getStationTone(selected, freeCount)}`}
                      aria-hidden="true"
                    />
                    {selectedFree}/{selectedTotal} cổng trống
                  </span>
                  {selectedStationMeta?.distance !== null && selectedStationMeta?.distance !== undefined && (
                    <span className="st-pill num">{formatKm(selectedStationMeta.distance)}</span>
                  )}
                  {selected.location && (
                    <a
                      className="st-pill st-pill--link"
                      href={directionsUrl(selected.location, here)}
                      target="_blank"
                      rel="noreferrer"
                      aria-label="Chỉ đường tới trạm trên Google Maps (mở tab mới)"
                    >
                      Chỉ đường ↗
                    </a>
                  )}
                </div>
              </div>
            </div>

            {detailError && (
              <p className="st-alert st-alert--error" role="alert">
                {detailError}
              </p>
            )}

            {holdError && (
              <p className="st-alert st-alert--error" role="alert">
                {holdError.message}
                {holdError.code === 'INSUFFICIENT_BALANCE' && (
                  <Link to={`/vi?amount=${holdError.details?.minTopup ?? ''}`} className="btn btn--sm st-alert__btn">Nạp tiền</Link>
                )}
              </p>
            )}

            <section className="st-step" aria-labelledby="st-step-ports">
              <div className="st-step__head">
                <h2 id="st-step-ports" className="st-step__title">
                  {isDriver ? 'Chọn cổng sạc' : 'Trạng thái cổng sạc'}
                </h2>
              </div>

              <div className="st-ports">
                {(selected.ports ?? []).map((p) => {
                  const state = portState(p);
                  const isDown = state.tone === 'down';

                  if (!isDriver) {
                    return (
                      <div key={p.id} className={`st-port st-port--static st-port--${state.tone}`}>
                        <div className="st-port__top">
                          <strong className="num">Cổng {p.portNumber}</strong>
                        </div>
                        <span className={`st-port__status st-port__status--${state.tone}`}>
                          <i className={`st-dot st-dot--${state.tone}`} aria-hidden="true" />
                          {state.text}
                        </span>
                        {isDown && <small className="st-port__reason">{disabledReason(p)}</small>}
                      </div>
                    );
                  }

                  const mine = myHold?.portId === p.id;
                  const reserved = isReserved(p, clockNow);
                  const heldByOther = myBookings !== null && reserved && !mine;
                  const canCharge = !isDown && !heldByOther && (mine || reserved || state.tone === 'free' || p.status === 'plugged');
                  const canHold = !myHold && state.tone === 'free';
                  return (
                    <div key={p.id} className={`st-port st-port--static st-port--${state.tone}`}>
                      <div className="st-port__top">
                        <strong className="num">{p.code ?? '—'}</strong>
                      </div>
                      <small className="num">
                        {p.maxPowerKw ?? '—'} kW · {p.pricePerKwh == null ? '—' : `${Math.round(p.pricePerKwh).toLocaleString('vi-VN')}đ`}/kWh
                      </small>
                      <span className={`st-port__status st-port__status--${state.tone}`}>
                        <i className={`st-dot st-dot--${state.tone}`} aria-hidden="true" />
                        {state.text}
                      </span>
                      {mine && <small className="num">Bạn đang giữ, đến {hhmm(myHold.endTime)}</small>}
                      {heldByOther && <small className="num">Đến {hhmm(p.reservedUntil)}</small>}
                      {isDown && <small className="st-port__reason">{disabledReason(p)}</small>}
                      {canCharge && (
                        <Link to={`/sac/${p.code}`} className="btn btn--primary btn--sm">Sạc tại cổng này</Link>
                      )}
                      {canHold && (
                        <button type="button" className="btn btn--sm" disabled={holdBusy} aria-busy={holdBusy || undefined} onClick={() => holdPort(p)}>
                          Giữ {holdMinutes} phút
                        </button>
                      )}
                      {mine && (
                        <button type="button" className="btn btn--sm" disabled={holdBusy} aria-busy={holdBusy || undefined} onClick={releaseHold}>
                          Huỷ giữ
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>

              {!isDriver && (
                <p className="st-note">
                  Tài khoản quản lý/quản trị chỉ xem trạng thái trạm và cổng.
                </p>
              )}
            </section>
          </div>
        ) : (
          <div ref={panelBodyRef} className="st-panel__body">
            <div className="st-panel__head">
              <div>
                <h1 className="st-panel__title">Tìm trạm sạc</h1>
                <p className="st-panel__sub">
                  {visible.length}/{stations.length} trạm ·{' '}
                  {isLive ? 'cập nhật trực tiếp' : freshAt ? `dữ liệu lúc ${hhmm(freshAt)}` : 'chưa có dữ liệu'}
                </p>
              </div>
              {isLive && (
                <span className="st-live-badge" aria-label="Đang cập nhật trực tiếp">
                  <i className="st-live-dot keep-motion" aria-hidden="true" />
                  Live
                </span>
              )}
            </div>

            <div className="st-tabs" role="group" aria-label="Lọc danh sách trạm">
              <button
                type="button"
                className={`st-tab keep-motion${tab === 'free' ? ' is-on' : ''}`}
                aria-pressed={tab === 'free'}
                onClick={() => handleTabClick('free')}
              >
                Còn trống
              </button>
              <button
                type="button"
                className={`st-tab keep-motion${tab === 'near' ? ' is-on' : ''}`}
                aria-pressed={tab === 'near'}
                onClick={() => handleTabClick('near')}
              >
                Gần tôi
              </button>
              <button
                type="button"
                className={`st-tab keep-motion${tab === 'all' ? ' is-on' : ''}`}
                aria-pressed={tab === 'all'}
                onClick={() => handleTabClick('all')}
              >
                Tất cả
              </button>
            </div>

            {powerLevels.length > 1 && (
              <select
                className="field__input"
                aria-label="Lọc theo công suất cổng"
                value={minPowerKw}
                onChange={(e) => setPowerPick(Number(e.target.value))}
              >
                <option value={0}>Mọi công suất</option>
                {powerLevels.slice(1).map((kw) => (
                  <option key={kw} value={kw}>Từ {kw.toLocaleString('vi-VN')} kW</option>
                ))}
              </select>
            )}

            {tab === 'near' && !here && (
              <div className="st-near-prompt">
                <span>{locating ? 'Đang xác định vị trí của bạn…' : 'Bật vị trí để xếp trạm gần bạn nhất lên đầu.'}</span>
                {!locating && (
                  <button type="button" className="st-near-prompt__btn" onClick={locate}>
                    Lấy vị trí
                  </button>
                )}
              </div>
            )}

            {stations.length === 0 ? (
              <div className="st-empty">
                <div className="flex items-center gap-4">
                  <Mascot pose="thinking" size={88} flush />
                  <p className="st-empty__msg">Chưa có trạm sạc nào đang hoạt động.</p>
                </div>
              </div>
            ) : visible.length === 0 ? (
              <div className="st-empty">
                {/* Xếp ngang: trên điện thoại xếp dọc thì nút Bỏ lọc tụt xuống dưới thanh Bản đồ / Danh sách */}
                <div className="flex items-center gap-4">
                  <Mascot pose="thinking" size={88} flush />
                  <p className="st-empty__msg">Không có trạm khớp bộ lọc</p>
                </div>
                {hasActiveFilter && (
                  <button type="button" className="btn keep-motion" onClick={resetFilters}>
                    Bỏ lọc
                  </button>
                )}
              </div>
            ) : (
              <ul className="st-list" aria-label="Danh sách trạm sạc">
                {visible.map((st) => {
                  const isDim = st.free === 0 || st.tone === 'off';
                  const isActive = st.id === selectedId;
                  const metaParts = [
                    `${st.free}/${st.total} cổng trống`,
                    st.distance !== null ? `cách ${formatKm(st.distance)}` : null,
                  ]
                    .filter(Boolean)
                    .join(', ');

                  return (
                    <li key={st.id}>
                      <button
                        type="button"
                        className={`st-row keep-motion${isDim ? ' st-row--dim' : ''}${isActive ? ' st-row--active' : ''}`}
                        data-station={st.id}
                        aria-label={`${st.name}, ${metaParts}`}
                        onClick={() => openStation(st.id)}
                      >
                        <span className={`st-row__dot st-dot st-dot--${st.tone}`} aria-hidden="true" />
                        <span className="st-row__main">
                          <span className="st-row__name">{st.name}</span>
                          <span className="st-row__meta num">
                            <span className={`st-row__avail st-row__avail--${st.tone}`}>
                              {st.free}/{st.total} cổng trống
                            </span>
                            {st.distance !== null && <span>· {formatKm(st.distance)}</span>}
                          </span>
                        </span>
                        <span className="st-row__chev" aria-hidden="true">
                          ›
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        )}
      </aside>

      {/* Nút chuyển Bản đồ / Danh sách giữa đáy trên điện thoại */}
      <div className="st-mobile-toggle" role="group" aria-label="Chuyển chế độ xem">
        <button
          type="button"
          className={`st-mobile-toggle__btn keep-motion${sheetSnap === 'low' ? ' is-on' : ''}`}
          aria-pressed={sheetSnap === 'low'}
          onClick={() => setSheetSnap('low')}
        >
          Bản đồ
        </button>
        <button
          type="button"
          className={`st-mobile-toggle__btn keep-motion${sheetSnap !== 'low' ? ' is-on' : ''}`}
          aria-pressed={sheetSnap !== 'low'}
          onClick={() => setSheetSnap(selected ? 'full' : 'half')}
        >
          {selected ? 'Chi tiết' : 'Danh sách'}
        </button>
      </div>

    </div>
  );
}
