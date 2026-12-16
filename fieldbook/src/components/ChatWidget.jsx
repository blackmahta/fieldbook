import { useEffect, useRef, useState } from 'react';
import { aiChat } from '../api/api.js';
import { ChatFieldCard, ChatGameCard } from './ChatCards.jsx';

const STARTERS = [
  'Найти крытое поле 6×6 в Асанбае сегодня вечером',
  'Куда пойти поиграть завтра в обед до 2000 сом?',
  'Подбери поле с открытым сбором игроков',
];
const GREETING = 'Привет! Я подберу футбольное поле в Бишкеке и свободное время. Опишите, что нужно, или выберите подсказку.';
const HISTORY = 10; // сколько последних сообщений уходит на сервер

// Плавающий AI-помощник. История хранится в состоянии на время сессии (до обновления страницы).
export default function ChatWidget() {
  const [open, setOpen] = useState(false);
  const [messages, setMessages] = useState([]); // { id, role, text, fields?, games?, suggestions? }
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const nextId = useRef(1);
  const listRef = useRef(null);
  const inputRef = useRef(null);
  const seq = useRef(0); // «Очистить» во время ответа не должно вернуть старый ответ

  useEffect(() => {
    if (!open) return;
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => {
    const el = listRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [messages, busy, open]);

  useEffect(() => {
    if (!open) return undefined;
    const onKey = (e) => { if (e.key === 'Escape') setOpen(false); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open]);

  async function send(raw) {
    const content = raw.trim();
    if (!content || busy) return;
    const userMsg = { id: nextId.current++, role: 'user', text: content };
    const history = [...messages, userMsg];
    setMessages(history);
    setText('');
    setBusy(true);
    const id = ++seq.current;
    try {
      const data = await aiChat(history.slice(-HISTORY).map((m) => ({ role: m.role, content: m.text })));
      if (id !== seq.current) return;
      setMessages((list) => [...list, {
        id: nextId.current++, role: 'assistant', text: data.reply,
        fields: data.matchedFields, games: data.matchedGames, suggestions: data.suggestions,
      }]);
    } catch (err) {
      if (id !== seq.current) return;
      setMessages((list) => [...list, { id: nextId.current++, role: 'assistant', text: err.message, error: true }]);
    } finally {
      if (id === seq.current) setBusy(false);
    }
  }

  function clear() {
    seq.current += 1;
    setMessages([]);
    setBusy(false);
    setText('');
    inputRef.current?.focus();
  }

  const close = () => setOpen(false);
  const lastId = messages.length ? messages[messages.length - 1].id : null;

  return (
    <>
      {!open && (
        <button type="button" className="chat-fab" onClick={() => setOpen(true)} aria-label="Открыть AI-помощника">
          <span aria-hidden="true">✨</span> AI-помощник
        </button>
      )}

      {open && (
        <section className="chat" role="dialog" aria-label="AI-помощник">
          <header className="chat__head">
            <strong>✨ AI-помощник</strong>
            <span className="chat__actions">
              {messages.length > 0 && <button type="button" className="link-btn small" onClick={clear}>Очистить диалог</button>}
              <button type="button" className="chat__close" onClick={close} aria-label="Закрыть">×</button>
            </span>
          </header>

          <div className="chat__list" ref={listRef} aria-live="polite">
            <div className="chat-msg chat-msg--bot">{GREETING}</div>
            {messages.length === 0 && (
              <div className="chat-chips">
                {STARTERS.map((s) => <button key={s} type="button" className="chip" onClick={() => send(s)}>{s}</button>)}
              </div>
            )}

            {messages.map((m) => (
              <div key={m.id} className={`chat-row chat-row--${m.role}`}>
                <div className={`chat-msg chat-msg--${m.role === 'user' ? 'me' : 'bot'}${m.error ? ' chat-msg--error' : ''}`}>{m.text}</div>
                {m.fields?.map((f) => <ChatFieldCard key={`${m.id}-${f.id}`} field={f} onNavigate={close} />)}
                {m.games?.map((g) => <ChatGameCard key={`${m.id}-g${g.id}`} game={g} onNavigate={close} />)}
                {m.id === lastId && m.suggestions?.length > 0 && !busy && (
                  <div className="chat-chips">
                    {m.suggestions.map((s) => <button key={s.label} type="button" className="chip" onClick={() => send(s.message)}>{s.label}</button>)}
                  </div>
                )}
              </div>
            ))}

            {busy && <div className="chat-msg chat-msg--bot chat-typing" role="status">Ассистент печатает<span className="dots" aria-hidden="true"><i>.</i><i>.</i><i>.</i></span></div>}
          </div>

          <form className="chat__form" onSubmit={(e) => { e.preventDefault(); send(text); }}>
            <input ref={inputRef} className="input" value={text} maxLength={500} placeholder="Например: 6×6 в Джале завтра вечером"
              aria-label="Сообщение ассистенту" onChange={(e) => setText(e.target.value)} />
            <button className="btn" type="submit" disabled={busy || !text.trim()}>Отправить</button>
          </form>
        </section>
      )}
    </>
  );
}
