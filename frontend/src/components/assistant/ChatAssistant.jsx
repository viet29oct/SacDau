import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import Button from '../ui/Button';
import BatteryBuddy from './BatteryBuddy';
import {
  CLARIFY,
  MAX_LENGTH,
  OUT_OF_SCOPE,
  STARTERS,
  STORAGE_KEY,
  applyConfig,
  classify,
  normalize,
  relatedFor,
} from './assistantBrain';

// Lịch sử chat giữ trong phiên trình duyệt để chuyển trang Trạm sạc <-> Đặt chỗ không mất.
// Lịch sử có mã check-in nên gắn với userId, và logout() xoá key này
const MAX_MESSAGES = 40;
const STATIONS_SHOWN = 5;

const GREETING = {
  from: 'bot',
  text: 'Chào bạn, mình là trợ lý SạcĐâu. Mình trả lời về trạm sạc, đặt chỗ, cọc, check-in và giá sạc trên trang này.',
  chips: STARTERS,
};

const BOOKING_LABEL = {
  pending: 'chờ trả cọc',
  confirmed: 'đã cọc',
  checked_in: 'đã check-in',
};

// Mascot pin đổi tư thế theo tình huống: chào, đang tra cứu, tìm được, lỗi/từ chối, ngoài giờ phục vụ
const MOODS = ['hello', 'thinking', 'found', 'oops', 'sleepy'];
const mascotSrc = (mood) => `/images/mascot/${mood}.webp`;
const FOUND_INTENTS = new Set(['freePorts', 'myBookings']);
// Trả lời luôn chờ ít nhất chừng này để người dùng kịp thấy mascot "đang nghĩ" rồi mới đổi tư thế
const MIN_THINK_MS = 1100;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

const fmt = (iso) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function isFree(p) {
  return p.serviceStatus !== 'maintenance' && p.online && p.status === 'idle';
}

function portText(p) {
  if (p.serviceStatus === 'maintenance') return 'bảo trì';
  if (!p.online) return 'mất kết nối';
  if (p.status === 'fault') return 'lỗi';
  return p.status === 'charging' ? 'đang sạc' : 'trống';
}

// Tên trạm có trong câu hỏi không ("trạm Cầu Giấy còn trống không")
function mentionedStations(stations, text) {
  return stations.filter((s) => {
    const name = normalize(s.name).replace(/^tram (sac )?/, '');
    return name.length >= 2 && ` ${text} `.includes(` ${name} `);
  });
}

async function answerFreePorts(text) {
  const stations = await api.get('/stations');
  const named = mentionedStations(stations, text);
  if (named.length > 0) {
    return named
      .map((s) => {
        const free = s.ports.filter(isFree).length;
        const ports = s.ports.map((p) => `Cổng ${p.portNumber}: ${portText(p)}`).join(', ');
        return `${s.name}: ${free}/${s.ports.length} cổng trống (${ports}).`;
      })
      .join('\n');
  }

  const withFree = stations
    .map((s) => ({ name: s.name, free: s.ports.filter(isFree).length, total: s.ports.length }))
    .filter((s) => s.free > 0)
    .sort((a, b) => b.free - a.free);
  if (withFree.length === 0) {
    return 'Hiện chưa trạm nào có cổng trống. Bạn vẫn đặt chỗ trước cho khung giờ sau được ở trang "Trạm sạc".';
  }
  const lines = withFree.slice(0, STATIONS_SHOWN).map((s) => `• ${s.name}: ${s.free}/${s.total} cổng`);
  const more = withFree.length > STATIONS_SHOWN ? `\n…và ${withFree.length - STATIONS_SHOWN} trạm khác, xem đủ ở trang "Trạm sạc".` : '';
  return `Đang có ${withFree.length} trạm còn cổng trống:\n${lines.join('\n')}${more}`;
}

async function answerMyBookings() {
  const [bookings, stations] = await Promise.all([api.get('/bookings/me'), api.get('/stations')]);
  const portName = {};
  for (const s of stations) for (const p of s.ports) portName[p.id] = `${s.name} · Cổng ${p.portNumber}`;

  const now = Date.now();
  const active = bookings
    .filter((b) => BOOKING_LABEL[b.status] && new Date(b.endTime).getTime() > now)
    .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
  if (active.length === 0) return 'Bạn chưa có lượt đặt chỗ nào sắp tới. Muốn đặt thì hỏi mình "Cách đặt chỗ" nhé.';

  const lines = active.map((b) => {
    const where = portName[b.portId] ?? 'trạm đã ngừng hoạt động';
    const code = b.checkInCode ? `\n  Mã check-in: ${b.checkInCode}` : '';
    const pay = b.status === 'pending' ? '\n  Chưa trả cọc: bấm "Trả cọc" ở trang Đặt chỗ của tôi.' : '';
    return `• #${b.id} ${where}, ${fmt(b.startTime)} (${BOOKING_LABEL[b.status]})${code}${pay}`;
  });
  return `Lượt đặt chỗ sắp tới của bạn:\n${lines.join('\n')}`;
}

// Giá, cọc, giờ phục vụ lấy 1 lần mỗi lần tải trang; lỗi thì lần hỏi sau lấy lại
let configPromise = null;
function loadConfig() {
  configPromise ??= api
    .get('/config')
    .then(applyConfig)
    .catch((err) => {
      configPromise = null;
      throw err;
    });
  return configPromise;
}

async function answerIntent(intent, text) {
  if (intent.kind === 'text') {
    await loadConfig();
    return intent.answer();
  }
  if (intent.id === 'freePorts') return answerFreePorts(text);
  if (intent.id === 'myBookings') return answerMyBookings();
  return OUT_OF_SCOPE;
}

function loadState(userId) {
  try {
    const saved = JSON.parse(sessionStorage.getItem(STORAGE_KEY));
    if (saved?.userId === userId && Array.isArray(saved.messages) && saved.messages.length > 0) return saved;
  } catch {
    // dữ liệu hỏng hoặc trình duyệt chặn storage thì bắt đầu lại
  }
  return { userId, open: false, messages: [GREETING] };
}

export default function ChatAssistant() {
  const { user } = useAuth();
  const [state, setState] = useState(() => loadState(user?.id));
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const toggleRef = useRef(null);
  const { open, messages } = state;

  // Đổi tài khoản trên cùng tab thì không dùng lại lịch sử của người trước
  if (state.userId !== user?.id) setState(loadState(user?.id));

  useEffect(() => {
    if (state.userId == null) return;
    try {
      sessionStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // storage bị chặn hoặc đầy: chỉ mất lịch sử khi chuyển trang
    }
  }, [state]);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open, thinking]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    // Tải sẵn các tư thế để lúc đổi không bị chớp
    for (const m of MOODS) new Image().src = mascotSrc(m);
  }, [open]);

  // Chuyển trang lúc đang tra cứu thì câu trả lời mất theo trang cũ: trả lời lại câu còn treo
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || user?.role !== 'driver') return;
    resumed.current = true;
    const last = state.messages[state.messages.length - 1];
    if (last?.from === 'me') reply(last.text);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Trợ lý viết cho tài xế (đặt chỗ, cọc, check-in); quản lý trạm và admin không cần
  if (user?.role !== 'driver') return null;

  const setOpen = (value) => setState((s) => ({ ...s, open: value }));
  const push = (msg) => setState((s) => ({ ...s, messages: [...s.messages, msg].slice(-MAX_MESSAGES) }));

  function close() {
    setOpen(false);
    toggleRef.current?.focus();
  }

  function clear() {
    setState((s) => ({ ...s, messages: [GREETING] }));
    inputRef.current?.focus();
  }

  function ask(question) {
    const text = question.trim().slice(0, MAX_LENGTH);
    if (!text || thinking) return;
    setInput('');
    push({ from: 'me', text });
    reply(text);
  }

  async function reply(text) {
    const result = classify(text);
    setThinking(true);
    const started = Date.now();
    const settle = () => wait(Math.max(0, MIN_THINK_MS - (Date.now() - started)));
    if (result.type === 'refuse') {
      await settle();
      setThinking(false);
      push({ from: 'bot', text: OUT_OF_SCOPE, tone: 'refuse', chips: STARTERS.slice(0, 3) });
      return;
    }
    if (result.type === 'clarify') {
      // Đoán được chủ đề thì gợi ý đúng câu để bấm, không tự trả lời thay
      const guess = result.intent?.example;
      await settle();
      setThinking(false);
      push(
        guess
          ? { from: 'bot', text: `Mình chỉ hỗ trợ về trạm sạc SạcĐâu. Có phải bạn muốn hỏi "${guess}"?`, chips: [guess] }
          : { from: 'bot', text: CLARIFY, chips: STARTERS },
      );
      return;
    }

    const parts = [];
    let failed = false;
    for (const intent of result.intents) {
      try {
        parts.push(await answerIntent(intent, result.text));
      } catch (err) {
        failed = true;
        parts.push(`Mình chưa lấy được dữ liệu (${err.message}). Bạn thử lại sau ít phút.`);
      }
    }
    await settle();
    setThinking(false);
    const found = !failed && result.intents.some((i) => FOUND_INTENTS.has(i.id));
    push({
      from: 'bot',
      text: parts.join('\n\n'),
      chips: relatedFor(result.intents),
      ...(failed ? { tone: 'error' } : {}),
      ...(found ? { mood: 'found' } : {}),
    });
  }

  const last = messages[messages.length - 1];
  const hour = new Date().getHours();
  const offHours = hour < 6 || hour >= 22;
  const mood = thinking
    ? 'thinking'
    : last?.tone === 'refuse' || last?.tone === 'error'
      ? 'oops'
      : last?.mood === 'found'
        ? 'found'
        : offHours
          ? 'sleepy'
          : 'hello';

  return (
    <div className="assistant">
      {open && (
        <section
          className="assistant__panel"
          role="dialog"
          aria-label="Trợ lý SạcĐâu"
          onKeyDown={(e) => e.key === 'Escape' && close()}
        >
          <header className="assistant__head">
            <img className="assistant__avatar keep-motion" src={mascotSrc(mood)} width="56" height="56" alt="" />
            <div className="assistant__who">
              <h2 className="assistant__title">Trợ lý SạcĐâu</h2>
              <p className="assistant__scope">{offHours ? 'Ngoài giờ 6h–22h, mình vẫn trả lời được' : 'Hỏi về trạm, đặt chỗ, cọc, giá sạc'}</p>
            </div>
            <div className="assistant__tools">
              <button type="button" className="assistant__tool" onClick={clear} disabled={thinking}>
                Xoá
              </button>
              <button type="button" className="assistant__tool" aria-label="Đóng trợ lý" onClick={close}>
                ×
              </button>
            </div>
          </header>

          <ol className="assistant__list" ref={listRef} aria-live="polite">
            {messages.map((m, i) => (
              <li key={i} className={`assistant__msg assistant__msg--${m.from}${m.tone ? ` assistant__msg--${m.tone}` : ''}`}>
                <span className="visually-hidden">{m.from === 'me' ? 'Bạn: ' : 'Trợ lý: '}</span>
                {m.text}
              </li>
            ))}
            {thinking && (
              <li className="assistant__msg assistant__msg--bot assistant__msg--wait" role="status">
                <img className="assistant__wait-art" src={mascotSrc('thinking')} width="28" height="28" alt="" />
                <span>Đang tra cứu</span>
                <span className="assistant__dots keep-motion" aria-hidden="true"><i className="keep-motion" /><i className="keep-motion" /><i className="keep-motion" /></span>
              </li>
            )}
          </ol>

          {!thinking && last?.from === 'bot' && last.chips?.length > 0 && (
            <div className="assistant__chips" aria-label="Câu hỏi gợi ý">
              {last.chips.map((c) => (
                <button key={c} type="button" className="assistant__chip" onClick={() => ask(c)}>
                  {c}
                </button>
              ))}
            </div>
          )}

          <form
            className="assistant__form"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <label htmlFor="assistant-input" className="visually-hidden">
              Câu hỏi về trạm sạc
            </label>
            <input
              id="assistant-input"
              ref={inputRef}
              className="field__input"
              autoComplete="off"
              maxLength={MAX_LENGTH}
              placeholder="Hỏi về trạm sạc, đặt chỗ, cọc…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <Button type="submit" className="btn--sm" disabled={thinking || !input.trim()}>
              Gửi
            </Button>
          </form>
        </section>
      )}

      <Button
        ref={toggleRef}
        variant={open ? 'secondary' : 'primary'}
        className="assistant__toggle"
        aria-expanded={open}
        onClick={() => (open ? close() : setOpen(true))}
      >
        {!open && <BatteryBuddy className="assistant__icon" />}
        {open ? 'Đóng trợ lý' : 'Hỏi trợ lý'}
      </Button>
    </div>
  );
}
