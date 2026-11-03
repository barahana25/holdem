import { motion } from 'framer-motion';
import { useEffect, useRef, useState } from 'react';
import { CHAT_MAX, QUICK_CHATS, REACTIONS } from '../../online/protocol';
import { useOnline } from '../../store/onlineStore';

// 방 채팅과 반응 이모지 (D-040). 반응은 게임 중이면 내 자리 위에 말풍선으로 뜬다.

export function ChatPanel() {
  const chat = useOnline((s) => s.chat);
  const send = useOnline((s) => s.sendChat);
  const react = useOnline((s) => s.react);
  const [text, setText] = useState('');
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (box.current) box.current.scrollTop = box.current.scrollHeight;
  }, [chat.length]);
  return (
    <section className="panel chat-panel">
      <header className="panel-head">
        <h2>채팅</h2>
      </header>
      <div className="chat-log" ref={box}>
        {chat.length === 0 && <div className="muted small">인사를 건네 보세요 👋</div>}
        {chat.map((c) => (
          <motion.div key={c.id} className={`chat-line${c.from === '💸' ? ' sys' : ''}`} initial={{ opacity: 0, x: -14, scale: 0.96 }} animate={{ opacity: 1, x: 0, scale: 1 }} transition={{ type: 'spring', duration: 0.4, bounce: 0.3 }}>
            <b>{c.from}</b> {c.text}
          </motion.div>
        ))}
      </div>
      <div className="quick-chats">
        {QUICK_CHATS.map((q) => (
          <button key={q} className="chip-btn" onClick={() => send(q)} title="바로 보내기">
            {q}
          </button>
        ))}
      </div>
      <div className="reactions">
        {REACTIONS.map((e) => (
          <button key={e} className="react-btn" onClick={() => react(e)} title="반응 보내기">
            {e}
          </button>
        ))}
      </div>
      <form
        className="chat-form"
        onSubmit={(e) => {
          e.preventDefault();
          const t = text.trim();
          if (!t) return;
          send(t);
          setText('');
        }}
      >
        {/* 입력 중에는 단축키(F·C·R·A)가 동작하지 않는다 (useHotkeys가 입력란을 건너뛴다) */}
        <input value={text} onChange={(e) => setText(e.target.value)} maxLength={CHAT_MAX} placeholder="메시지" aria-label="채팅 입력" />
        <button className="btn small-btn" disabled={!text.trim()}>보내기</button>
      </form>
    </section>
  );
}
