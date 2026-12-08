import { useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import Button from '../ui/Button';
import { CLARIFY, classify, OUT_OF_SCOPE } from './assistantBrain';

const SUGGESTIONS = ['Trạm nào còn trống?', 'Mã check-in của tôi', 'Cách đặt chỗ', 'Huỷ có mất cọc không?', 'Giá sạc bao nhiêu?'];

const BOOKING_LABEL = {
  pending: 'chờ trả cọc',
  confirmed: 'đã cọc',
  checked_in: 'đã check-in',
};

const fmt = (iso) => new Date(iso).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });

function isFree(p) {
  return p.serviceStatus !== 'maintenance' && p.online && p.status === 'idle';
}

// Hai câu cần dữ liệu thật: hỏi thẳng API, không bịa số
async function answerLive(id) {
  if (id === 'freePorts') {
    const stations = await api.get('/stations');
    const withFree = stations
      .map((s) => ({ name: s.name, free: s.ports.filter(isFree).length, total: s.ports.length }))
      .filter((s) => s.free > 0);
    if (withFree.length === 0) return 'Hiện chưa trạm nào có cổng trống. Bạn có thể đặt chỗ trước cho khung giờ sau ở trang "Trạm sạc".';
    return `Đang có cổng trống:\n${withFree.map((s) => `• ${s.name}: ${s.free}/${s.total} cổng`).join('\n')}`;
  }

  if (id === 'myBookings') {
    const bookings = await api.get('/bookings/me');
    const active = bookings
      .filter((b) => BOOKING_LABEL[b.status])
      .sort((a, b) => new Date(a.startTime) - new Date(b.startTime));
    if (active.length === 0) return 'Bạn chưa có lượt đặt chỗ nào đang hiệu lực. Muốn đặt thì hỏi mình "cách đặt chỗ" nhé.';
    const lines = active.map((b) => {
      const code = b.checkInCode ? `, mã check-in ${b.checkInCode}` : '';
      const pay = b.status === 'pending' ? ' (bấm "Trả cọc" ở trang Đặt chỗ của tôi)' : '';
      return `• #${b.id} lúc ${fmt(b.startTime)}: ${BOOKING_LABEL[b.status]}${code}${pay}`;
    });
    return `Đặt chỗ của bạn:\n${lines.join('\n')}`;
  }

  return OUT_OF_SCOPE;
}

export default function ChatAssistant() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([
    { from: 'bot', text: 'Chào bạn, mình là trợ lý SacDau. Hỏi mình về trạm sạc, đặt chỗ, cọc, check-in hoặc giá sạc nhé.' },
  ]);
  const [input, setInput] = useState('');
  const [thinking, setThinking] = useState(false);
  const listRef = useRef(null);
  const inputRef = useRef(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, open]);

  useEffect(() => {
    if (open) inputRef.current?.focus();
  }, [open]);

  async function ask(question) {
    const text = question.trim();
    if (!text || thinking) return;
    setInput('');
    setMessages((m) => [...m, { from: 'me', text }]);

    const result = classify(text);
    let reply;
    let suggest = null;
    if (result.type === 'refuse') {
      reply = OUT_OF_SCOPE;
    } else if (result.type === 'clarify') {
      // Đoán được chủ đề thì gợi ý đúng câu hỏi để bấm, không tự trả lời thay
      if (result.intent?.example) {
        reply = `Mình chỉ hỗ trợ về trạm sạc SacDau. Có phải bạn muốn hỏi "${result.intent.example}"?`;
        suggest = result.intent.example;
      } else {
        reply = CLARIFY;
      }
    } else if (result.intent.kind === 'text') {
      reply = result.intent.answer();
    } else {
      setThinking(true);
      try {
        reply = await answerLive(result.intent.id);
      } catch (err) {
        reply = `Mình chưa lấy được dữ liệu: ${err.message}`;
      } finally {
        setThinking(false);
      }
    }
    setMessages((m) => [...m, { from: 'bot', text: reply, suggest }]);
  }

  return (
    <div className="assistant">
      {open && (
        <section className="assistant__panel" aria-label="Trợ lý SacDau">
          <div className="board__head">
            <h2 className="board__title">Trợ lý SacDau</h2>
            <button type="button" className="assistant__close" aria-label="Đóng trợ lý" onClick={() => setOpen(false)}>
              ×
            </button>
          </div>
          <ol className="assistant__list" ref={listRef} aria-live="polite">
            {messages.map((m, i) => (
              <li key={i} className={`assistant__msg assistant__msg--${m.from}`}>
                {m.text}
                {m.suggest && (
                  <button type="button" className="assistant__chip assistant__suggest" disabled={thinking} onClick={() => ask(m.suggest)}>
                    {m.suggest}
                  </button>
                )}
              </li>
            ))}
            {thinking && (
              <li className="assistant__msg assistant__msg--bot loading" role="status">
                Đang tra cứu…
              </li>
            )}
          </ol>
          <div className="assistant__chips">
            {SUGGESTIONS.map((s) => (
              <button key={s} type="button" className="assistant__chip" disabled={thinking} onClick={() => ask(s)}>
                {s}
              </button>
            ))}
          </div>
          <form
            className="assistant__form"
            onSubmit={(e) => {
              e.preventDefault();
              ask(input);
            }}
          >
            <label htmlFor="assistant-input" className="visually-hidden">
              Câu hỏi
            </label>
            <input
              id="assistant-input"
              ref={inputRef}
              className="field__input"
              autoComplete="off"
              maxLength={300}
              placeholder="Hỏi về trạm sạc…"
              value={input}
              onChange={(e) => setInput(e.target.value)}
            />
            <Button type="submit" className="btn--sm" disabled={thinking || !input.trim()}>
              Gửi
            </Button>
          </form>
        </section>
      )}
      <Button className="assistant__toggle" aria-expanded={open} onClick={() => setOpen(!open)}>
        {open ? 'Đóng trợ lý' : 'Hỏi trợ lý'}
      </Button>
    </div>
  );
}
