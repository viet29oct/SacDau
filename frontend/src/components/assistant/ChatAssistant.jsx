import { useEffect, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { Link } from 'react-router-dom';
import { END_REASON_LABEL, IDLE_FEE_REASONS, getPortByCode, getWallet, idleFeeCutoff, idleGraceLeftMs, runningCost } from '../../api/charging';
import { api, onSessionGone } from '../../api/client';
import { useAuth } from '../../context/AuthContext';
import { isReserved } from '../../utils/portState';
import Mascot, { preloadPoses } from '../mascot/Mascot';
import Button from '../ui/Button';
import BatteryBuddy from './BatteryBuddy';
import {
  CLARIFY,
  MAX_LENGTH,
  OUT_OF_SCOPE,
  REST_OUT_OF_SCOPE,
  RULES,
  STARTERS,
  STORAGE_KEY,
  applyConfig,
  classify,
  normalize,
  relatedFor,
} from './assistantBrain';

// Lịch sử chat giữ trong phiên trình duyệt để chuyển trang không mất.
// Lịch sử gắn với userId, và logout() xoá key này
const MAX_MESSAGES = 40;
const STATIONS_SHOWN = 5;

const GREETING = {
  from: 'bot',
  text: 'Chào bạn, mình là trợ lý SạcĐâu. Mình trả lời về trạm còn trống, cách sạc, giữ trụ, nạp ví và giá sạc trên trang này.',
  chips: STARTERS,
};

const vnd = (n) => `${Math.round(Number(n) || 0).toLocaleString('vi-VN')}đ`;
const money = (n) => (n == null ? '—' : vnd(n));
const clock = (time) =>
  new Date(time).toLocaleTimeString('vi-VN', { timeZone: 'Asia/Ho_Chi_Minh', hour: '2-digit', minute: '2-digit' });

// Mascot pin đổi tư thế theo tình huống: chào, đang tra cứu, tìm được, lỗi/từ chối, ban đêm
const MOODS = ['hello', 'thinking', 'found', 'oops', 'sleepy'];
const FOUND_INTENTS = new Set(['freePorts']);
// Trả lời luôn chờ ít nhất chừng này để người dùng kịp thấy mascot "đang nghĩ" rồi mới đổi tư thế
const MIN_THINK_MS = 1100;
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function isFree(p) {
  return p.serviceStatus !== 'maintenance' && p.online && p.status === 'idle' && !isReserved(p);
}

function portText(p) {
  if (p.serviceStatus === 'maintenance') return 'bảo trì';
  if (!p.online) return 'mất kết nối';
  if (p.status === 'fault') return 'lỗi';
  if (p.status === 'charging') return 'đang sạc';
  if (p.status === 'finished') return 'chờ rút súng';
  if (isReserved(p)) return 'đang giữ chỗ';
  return p.status === 'plugged' ? 'đã cắm súng' : 'trống';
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
    return 'Hiện chưa trạm nào có cổng trống. Bạn thử hỏi lại sau ít phút, hoặc xem bản đồ ở trang "Tìm trạm".';
  }
  const lines = withFree.slice(0, STATIONS_SHOWN).map((s) => `• ${s.name}: ${s.free}/${s.total} cổng`);
  const more = withFree.length > STATIONS_SHOWN ? `\n…và ${withFree.length - STATIONS_SHOWN} trạm khác, xem đủ ở trang "Tìm trạm".` : '';
  return `Đang có ${withFree.length} trạm còn cổng trống:\n${lines.join('\n')}${more}`;
}

// Bậc giá, số dư tối thiểu, phí chiếm chỗ lấy 1 lần mỗi lần tải trang; lỗi thì lần hỏi sau lấy lại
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
  // Hướng dẫn khi cháy phải hiện được cả lúc API đang lỗi
  if (intent.kind === 'fixed') return { text: intent.answer(), mood: 'oops' };
  if (intent.kind === 'text') {
    await loadConfig();
    return { text: intent.answer() };
  }
  if (intent.id === 'balance') {
    const { balance, minBalance } = await getWallet();
    // Số tiền chỉ nằm trong thẻ: phần chữ của tin nhắn có thể gửi sang AI làm lịch sử
    return { text: 'Số dư ví của bạn ở ngay bên dưới.', cards: [{ type: 'wallet', balance, minBalance }] };
  }
  return { text: await answerFreePorts(text) };
}

const HISTORY_SENT = 6;

// Vài lượt gần nhất để AI hiểu câu hỏi nối tiếp. Không kèm thẻ, và bỏ lời chào, câu từ chối, câu báo lỗi.
function historyFor(messages) {
  return messages
    .filter((m) => m.from === 'me' || (!m.tone && m.text !== GREETING.text))
    .slice(-HISTORY_SENT)
    .map((m) => ({ role: m.from === 'me' ? 'user' : 'assistant', text: m.text.slice(0, 1500) }));
}

// Bộ luật trả lời theo kết quả classify(): { text, cards, tone, mood, chips }
async function answerByRules(result) {
  if (result.type === 'refuse') {
    // Không phải chủ đề ngoài lề mà là bộ luật không hiểu (AI đang lỗi): đừng nói câu hỏi sai phạm vi
    return result.local
      ? { text: OUT_OF_SCOPE, tone: 'refuse', chips: STARTERS.slice(0, 3) }
      : { text: CLARIFY, chips: STARTERS };
  }
  if (result.type === 'clarify') {
    // Đoán được chủ đề thì gợi ý đúng câu để bấm, không tự trả lời thay
    const guess = result.intent?.example;
    return guess
      ? { text: `Mình chỉ hỗ trợ về trạm sạc SạcĐâu. Có phải bạn muốn hỏi "${guess}"?`, chips: [guess] }
      : { text: CLARIFY, chips: STARTERS };
  }

  const parts = [];
  let failed = false;
  for (const intent of result.intents) {
    try {
      parts.push(await answerIntent(intent, result.text));
    } catch (err) {
      failed = true;
      parts.push({ text: `Mình chưa lấy được dữ liệu (${err.message}). Bạn thử lại sau ít phút.` });
    }
  }
  const found = !failed && result.intents.some((i) => FOUND_INTENTS.has(i.id));
  const mood = found ? 'found' : parts.find((p) => p.mood)?.mood;
  return {
    text: [...parts.map((p) => p.text), ...(result.mixed ? [REST_OUT_OF_SCOPE] : [])].join('\n\n'),
    cards: parts.flatMap((p) => p.cards ?? []),
    chips: relatedFor(result.intents),
    ...(failed ? { tone: 'error' } : {}),
    ...(mood ? { mood } : {}),
  };
}

const RULES_CAN_ANSWER = new Set(['ASSISTANT_UNAVAILABLE', 'TOO_MANY_REQUESTS', 'INTERNAL_ERROR']);

async function answerByAi(text, result, previous) {
  try {
    const { reply, sources, cards } = await api.post('/assistant/chat', { message: text, history: historyFor(previous) });
    const waiting = cards.find((c) => c.session?.state === 'finished');
    if (waiting) {
      // Không lấy được mức phí thì dùng số mặc định trong RULES. Tính sẵn ở đây vì tải lại trang là RULES về mặc định.
      await loadConfig().catch(() => {});
      const port = await getPortByCode(waiting.session.portCode).then((r) => r.port).catch(() => null);
      waiting.idleFee = idleFeeLine(waiting.session, Date.now(), idleFeeCutoff(port));
    }
    return { text: reply, sources, cards, ai: true, chips: relatedFor(result.intents ?? []) };
  } catch (err) {
    // Mất mạng, hết phiên đăng nhập: bộ luật cũng không lấy được dữ liệu
    if (!RULES_CAN_ANSWER.has(err.code)) return { text: err.message, tone: 'error', chips: STARTERS.slice(0, 3) };

    const answer = await answerByRules(result);
    const why = err.code === 'TOO_MANY_REQUESTS' ? err.message : 'AI đang bận';
    // Bộ luật chỉ hỏi lại hoặc báo lỗi thì chưa phải câu trả lời
    const answered = result.type === 'answer' && !answer.tone;
    return { ...answer, notice: answered ? `${why}. Đây là câu trả lời có sẵn.` : `${why}.` };
  }
}

// Cùng câu với trang sạc, nhưng ghi giờ thay cho đếm ngược vì tin nhắn không tự cập nhật
function idleFeeLine(session, at, cutoff) {
  if (!IDLE_FEE_REASONS.includes(session.endReason) || !session.finishedAt) return 'Không tính phí chiếm chỗ';
  const left = idleGraceLeftMs(session, cutoff ?? at, RULES.idleGraceMinutes);
  if (left > 0 && cutoff) return 'Trụ mất kết nối, chưa tính phí chiếm chỗ';
  if (left > 0) return `Từ ${clock(at + left)} sẽ tính phí chiếm chỗ ${vnd(RULES.idleFeePerMin)}/phút`;
  const fee = Math.min(Math.floor(-left / 60000) * RULES.idleFeePerMin, RULES.idleFeeCap);
  if (cutoff) return `Trụ mất kết nối, phí chiếm chỗ tạm tính ${vnd(fee)} (tới ${clock(cutoff)})`;
  return `Đang tính phí chiếm chỗ: ${vnd(fee)} (tối đa ${vnd(RULES.idleFeeCap)})`;
}

function cardContent(card) {
  if (card.type === 'wallet') {
    const low = card.balance < card.minBalance ? `, chưa đủ mức tối thiểu ${vnd(card.minBalance)} để sạc` : '';
    return { text: `Số dư ví: ${vnd(card.balance)}${low}`, to: '/vi', label: 'Mở ví' };
  }
  if (card.type === 'hold') {
    const { hold } = card;
    return hold
      ? { text: `Bạn đang giữ ${hold.portCode} (${hold.stationName}) đến ${clock(hold.endTime)}`, to: `/sac/${hold.portCode}`, label: 'Mở trang sạc' }
      : { text: 'Bạn không giữ trụ nào', to: '/stations', label: 'Tìm trạm' };
  }
  const { session } = card;
  if (!session) return { text: 'Bạn chưa có phiên sạc nào', to: '/sac', label: 'Nhập mã cổng' };
  const energy = `${session.energyKwh.toLocaleString('vi-VN', { minimumFractionDigits: 3 })} kWh`;
  const reason = END_REASON_LABEL[session.endReason];
  const why = reason ? ` (${reason})` : '';
  if (session.state === 'starting') return { text: `Đang khởi động trụ ${session.portCode}`, to: `/sac/${session.portCode}`, label: 'Mở trang sạc' };
  if (session.state === 'charging') {
    return { text: `Đang sạc ở ${session.portCode}: ${energy}, tạm tính ${vnd(runningCost(session))}`, to: `/sac/${session.portCode}`, label: 'Mở trang sạc' };
  }
  if (session.state === 'finished') {
    return { text: `Đã dừng sạc ở ${session.portCode}, chờ rút súng: ${energy}, ${money(session.energyCost)}${why}`, more: card.idleFee, to: `/sac/${session.portCode}`, label: 'Mở trang sạc' };
  }
  const total = session.state === 'cancelled' ? 'không trừ tiền' : `${energy}, ${money(session.cost)}`;
  return { text: `Phiên gần nhất ở ${session.portCode}: ${total}${why}`, to: '/lich-su', label: 'Xem lịch sử' };
}

// Dữ liệu tài khoản backend trả thẳng cho web, AI không thấy. at: tin nhắn cũ vẫn nằm trong khung chat nên phải ghi giờ
function AccountCard({ card, at }) {
  const { text, more, to, label } = cardContent(card);
  return (
    <p className="assistant__card">
      {text}
      {more && <br />}
      {more} <span className="assistant__at">(lúc {clock(at)})</span> · <Link to={to} className="link">{label}</Link>
    </p>
  );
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

// Câu đang chờ trả lời. Giữ ngoài component vì chuyển trang là component bị gỡ, còn request vẫn chạy:
// trang mới chờ tiếp kết quả đó thay vì hỏi AI lần nữa.
let pending = null;
// Hết phiên thì câu đang chờ chỉ còn là lỗi "Chưa đăng nhập". Bỏ đi để đăng nhập lại xong thì hỏi lại từ đầu.
onSessionGone(() => {
  pending = null;
});

function startReply(userId, text, previous) {
  const result = classify(text);
  const answer = (result.local ? answerByRules(result) : answerByAi(text, result, previous)).then((a) => ({ at: Date.now(), ...a }));
  pending = { userId, text, answer };
  return answer;
}

export default function ChatAssistant() {
  const { user } = useAuth();
  const [state, setState] = useState(() => loadState(user?.id));
  const [thinking, setThinking] = useState(false);
  const listRef = useRef(null);
  const posesLoaded = useRef(false);
  const inputRef = useRef(null);
  const toggleRef = useRef(null);
  const panelRef = useRef(null);
  // draft: chữ đang gõ dở, nằm chung với lịch sử nên chuyển trang vẫn còn và logout() cũng xoá luôn
  const { open, messages, draft = '' } = state;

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

  // Đưa đầu tin mới nhất lên đầu khung: câu dài đọc từ đầu, câu ngắn thì trình duyệt tự dừng ở cuối danh sách
  useEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const newest = list.lastElementChild.getBoundingClientRect().top - list.getBoundingClientRect().top;
    list.scrollTo({ top: list.scrollTop + newest - parseFloat(getComputedStyle(list).paddingTop) });
  }, [messages, open, thinking]);

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
    // Tải sẵn các tư thế để lúc đổi không bị chớp
    if (!posesLoaded.current) preloadPoses(MOODS);
    posesLoaded.current = true;
  }, [open]);

  // Chuyển trang lúc đang tra cứu: nhận tiếp câu trả lời đang chờ. Tải lại trang thì request cũ mất, phải hỏi lại
  const resumed = useRef(false);
  useEffect(() => {
    if (resumed.current || user?.role !== 'driver') return;
    resumed.current = true;
    const last = state.messages[state.messages.length - 1];
    if (last?.from !== 'me') return;
    const waiting = pending?.userId === user.id && pending.text === last.text;
    showReply(waiting ? pending.answer : startReply(user.id, last.text, state.messages.slice(0, -1)));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user]);

  // Trợ lý viết cho tài xế (cách sạc, ví, giá); quản lý trạm và admin không cần
  if (user?.role !== 'driver') return null;

  const setOpen = (value) => setState((s) => ({ ...s, open: value }));
  const setDraft = (value) => setState((s) => ({ ...s, draft: value }));
  const push = (msg) => setState((s) => ({ ...s, messages: [...s.messages, msg].slice(-MAX_MESSAGES) }));

  function close() {
    // Màn thấp ẩn nút này khi khung đang mở, phải vẽ lại xong mới focus được
    flushSync(() => setOpen(false));
    toggleRef.current?.focus();
  }

  function clear() {
    setState((s) => ({ ...s, messages: [GREETING] }));
    inputRef.current?.focus();
  }

  // Chip bị gỡ và nút Gửi bị khoá lúc chờ, focus rơi về body thì Escape hết tác dụng. detail = 0 là bấm bằng
  // bàn phím; chạm hoặc chuột thì không đưa về ô nhập, kẻo điện thoại bật bàn phím che mất câu trả lời.
  function keepFocus(e) {
    (e.detail === 0 ? inputRef : panelRef).current?.focus();
  }

  function ask(question) {
    const text = question.trim().slice(0, MAX_LENGTH);
    if (!text || thinking) return;
    setDraft('');
    push({ from: 'me', text });
    showReply(startReply(user.id, text, messages));
  }

  async function showReply(waiting) {
    setThinking(true);
    const [answer] = await Promise.all([waiting, wait(MIN_THINK_MS)]);
    setThinking(false);
    push({ from: 'bot', ...answer });
  }

  const last = messages[messages.length - 1];
  const hour = new Date().getHours();
  const offHours = hour < 6 || hour >= 22;
  const mood = thinking
    ? 'thinking'
    : last?.tone === 'refuse' || last?.tone === 'error'
      ? 'oops'
      : (last?.mood ?? (offHours ? 'sleepy' : 'hello'));

  return (
    <div className="assistant">
      {open && (
        <section
          ref={panelRef}
          tabIndex={-1}
          className="assistant__panel"
          role="dialog"
          aria-label="Trợ lý SạcĐâu"
          onKeyDown={(e) => e.key === 'Escape' && close()}
        >
          <header className="assistant__head">
            <Mascot pose={mood} size={64} busy={thinking} still={last?.tone === 'error'} className="assistant__avatar" />
            <div className="assistant__who">
              <h2 className="assistant__title">Trợ lý SạcĐâu</h2>
              <p className="assistant__scope">Hỏi về trạm, giữ trụ, cách sạc, ví, giá</p>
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
                {m.cards?.map((card) => <AccountCard key={card.type} card={card} at={m.at} />)}
                {m.ai && (
                  <p className="assistant__meta">
                    AI Gemini trả lời{m.sources?.length > 0 && `, theo tài liệu: ${m.sources.join('; ')}`}
                  </p>
                )}
                {m.notice && <p className="assistant__meta">{m.notice}</p>}
              </li>
            ))}
            {thinking && (
              <li className="assistant__msg assistant__msg--bot assistant__msg--wait" role="status">
                <img className="assistant__wait-art" src="/images/mascot/thinking.webp" width="28" height="28" alt="" />
                <span>Đang tra cứu</span>
                <span className="assistant__dots keep-motion" aria-hidden="true"><i className="keep-motion" /><i className="keep-motion" /><i className="keep-motion" /></span>
              </li>
            )}
          </ol>

          {!thinking && last?.from === 'bot' && last.chips?.length > 0 && (
            <div className="assistant__chips" aria-label="Câu hỏi gợi ý">
              {last.chips.map((c) => (
                <button
                  key={c}
                  type="button"
                  className="assistant__chip"
                  onClick={(e) => {
                    ask(c);
                    keepFocus(e);
                  }}
                >
                  {c}
                </button>
              ))}
            </div>
          )}

          <form
            className="assistant__form"
            onSubmit={(e) => {
              e.preventDefault();
              ask(draft);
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
              aria-describedby="assistant-note"
              maxLength={MAX_LENGTH}
              placeholder="Hỏi về cách sạc, giữ trụ, giá…"
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
            />
            <Button type="submit" className="btn--sm" disabled={thinking || !draft.trim()} onClick={keepFocus}>
              Gửi
            </Button>
          </form>
          <p id="assistant-note" className="assistant__note">
            AI có thể sai. Đừng nhập thông tin cá nhân.
          </p>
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
        <span className="assistant__label">{open ? 'Đóng trợ lý' : 'Hỏi trợ lý'}</span>
      </Button>
    </div>
  );
}
