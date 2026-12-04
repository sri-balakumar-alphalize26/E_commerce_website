"use client";
/* ==========================================================================
   369 Mart — Support bot (floating button + chat)
   Button  white rounded square, bottom-right; headset bot face (option 3).
           Idle: gentle bob, eyes blink and glance, mic light pulses.
           Hover: head tilts. Sits above the green cart pill when it's shown.
           After a few seconds (once per visit) a "Need help?" bubble pops out
           and the bot waves; unread dot until the chat is opened.
   Chat    grows from the button (transform + opacity only — no blur, no
           clip-path), messages rise in, typing dots, quick-topic chips,
           action buttons that open the order / wallet / offers, and a
           "Talk to an agent" hand-off with a queue bar.
           Esc / close / backdrop (phones) shrinks it back into the button.
   Brain   the shop's own helpdesk, through support.js. Asking for a person
           opens a real ticket and everything said after that is kept on it.
   ========================================================================== */
import { useEffect, useLayoutEffect, useRef, useState } from "react";
import { useBrand } from "@/lib/brandClient";
import { Icon } from "./shared";
import { BOT_NAME, ask, callAgent, greeting, tellAgent, ticketNow } from "./support";

/* How often an open conversation with the team checks for their replies. */
const POLL_MS = 8000;
/* Sign-in from the chat comes back to the page it was asked on. */
const signIn = () => { window.location.href = "/login?next=" + encodeURIComponent(window.location.pathname + window.location.search); };

const reduced = () => typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
const CHAT_KEY = "369mart.chat";
const HINT_KEY = "369mart.botHint";
const ss = {
  get: (k, f) => { try { return JSON.parse(sessionStorage.getItem(k) || "null") ?? f; } catch (e) { return f; } },
  set: (k, v) => { try { sessionStorage.setItem(k, JSON.stringify(v)); } catch (e) {} },
};
const clock = (t) => new Date(t).toLocaleTimeString("en-IN", { hour: "numeric", minute: "2-digit" });

/* option 3 — headset support bot */
export function BotFace({ className = "" }) {
  return (
    <svg className={"sb-face " + className} viewBox="0 0 64 64" aria-hidden="true">
      <path className="sb-band" d="M9 34V28a23 23 0 0 1 46 0v6" />
      <g className="sb-head">
        <rect x="14" y="14" width="36" height="36" rx="13" fill="#0a78ab" />
        <rect x="16" y="15.5" width="32" height="12" rx="6" fill="#fff" opacity=".12" />
        <rect x="19" y="23" width="26" height="15" rx="7.5" fill="#e9f6fc" />
        <g className="sb-eyes">
          <circle cx="26" cy="30.5" r="3.4" fill="#083b59" />
          <circle cx="38" cy="30.5" r="3.4" fill="#083b59" />
        </g>
        <rect className="sb-mouth" x="27" y="42" width="10" height="3" rx="1.5" fill="#e9f6fc" opacity=".85" />
      </g>
      <rect className="sb-cup sb-l" x="5" y="28" width="9" height="15" rx="4.5" fill="#f7931e" />
      <rect className="sb-cup sb-r" x="50" y="28" width="9" height="15" rx="4.5" fill="#f7931e" />
      <path className="sb-boom" d="M54 43c0 8-6 11-14 11" />
      <rect className="sb-mic" x="33" y="50.5" width="9" height="6" rx="3" fill="#f7931e" />
    </svg>
  );
}

function Msg({ m, onChip, onAction, onQuote, chips }) {
  if (m.from === "sys") {
    return (
      <div className={"sb-sys" + (m.queue ? " sb-queue" : "")}>
        {m.queue && <i className="sb-qbar"><em /></i>}
        <span>{m.text}</span>
        {m.retry && <button type="button" className="sb-retry" onClick={() => onChip?.(m.retry, m)}>Try again</button>}
      </div>
    );
  }
  const mine = m.from === "me";
  return (
    <div className={"sb-msg " + (mine ? "sb-mine" : m.from === "agent" ? "sb-agent" : "sb-bot")} data-mid={m.id || undefined}>
      {!mine && <span className="sb-ava">{m.from === "agent" ? (m.name || "S")[0] : <BotFace />}</span>}
      <div className="sb-bubble-col">
        {m.from === "agent" && m.name && <b className="sb-who">{m.name}</b>}
        <p>
          {/* The question this answers, the way WhatsApp quotes one: tap it
              to go back up to where it was asked. */}
          {m.replyTo && (
            <button type="button" className="sb-quote" onClick={() => onQuote(m.replyTo.id)}
              aria-label={`Replying to: ${m.replyTo.text}. Show that message`}>
              <b>{m.replyTo.from === "me" ? "You" : BOT_NAME}</b>
              <span>{m.replyTo.text}</span>
            </button>
          )}
          {m.text}
        </p>
        {!!m.actions?.length && (
          <div className="sb-actions">
            {m.actions.map((a, k) => (
              <button key={a.label} style={{ "--k": k }} onClick={() => onAction(a)}>{a.label}<Icon n="right" size={14} /></button>
            ))}
          </div>
        )}
        <time>{clock(m.at)}</time>
        {!!chips?.length && (
          <div className="sb-chips">
            {chips.map((c, k) => <button key={c} style={{ "--k": k }} onClick={() => onChip(c)}>{c}</button>)}
          </div>
        )}
      </div>
    </div>
  );
}

export default function SupportBot({ onNav, hidden = false, lift = 0 }) {
  const { name: shopName } = useBrand();
  const [phase, setPhase] = useState("closed"); /* closed | open | closing */
  const [msgs, setMsgs] = useState([]);
  const [typing, setTyping] = useState(false);
  const [agent, setAgent] = useState(false);
  const [text, setText] = useState("");
  /* The greeting's topic buttons, offered again under any answer without its own. */
  const [start, setStart] = useState([]);
  const [hint, setHint] = useState(false);
  const [unread, setUnread] = useState(false);
  const [wave, setWave] = useState(false);
  /* Opened by a Help button on a page that normally hides the chat. */
  const [forced, setForced] = useState(false);
  const panel = useRef(null);
  const fab = useRef(null);
  const list = useRef(null);
  const input = useRef(null);
  const timers = useRef([]);
  const later = (fn, ms) => { const t = setTimeout(fn, reduced() ? Math.min(ms, 60) : ms); timers.current.push(t); return t; };
  useEffect(() => () => timers.current.forEach(clearTimeout), []);

  /* restore this visit's chat; greet hint once per visit */
  useEffect(() => {
    const saved = ss.get(CHAT_KEY, null);
    if (saved?.msgs?.length) { setMsgs(saved.msgs); setAgent(!!saved.agent); setStart(saved.start || []); }
    if (!ss.get(HINT_KEY, false)) {
      const t1 = setTimeout(() => { setHint(true); setUnread(true); setWave(true); setTimeout(() => setWave(false), 1600); }, 3500);
      const t2 = setTimeout(() => setHint(false), 11000);
      return () => { clearTimeout(t1); clearTimeout(t2); };
    }
  }, []);
  useEffect(() => { if (msgs.length) ss.set(CHAT_KEY, { msgs: msgs.slice(-60), agent, start }); }, [msgs, agent, start]);
  useEffect(() => { list.current?.scrollTo({ top: list.current.scrollHeight, behavior: reduced() ? "auto" : "smooth" }); }, [msgs, typing, phase]);

  const push = (m) => setMsgs((l) => [...l, { at: Date.now(), ...m }]);

  /* A guest asking for a person, or a lost session: say so, with the way in. */
  const offline = (e) =>
    e?.status === 401
      ? push({ from: "bot", text: "Sign in and I can help with your orders, refunds and payments.",
        actions: [{ label: "Sign in", go: ["login"] }] })
      : push({ from: "sys", text: "I couldn't reach support just now. Try again in a moment." });

  /* The server's transcript is the conversation once a person is involved. */
  const fromTicket = (t) => (t?.messages || []).map((m) => ({ ...m, at: m.at || Date.now() }));
  /* The ticket keeps words, not buttons: a bot answer's "Track order" stays
     on screen when the transcript is swapped in. */
  const keepButtons = (said, now) => said.map((m) => {
    if (m.from !== "bot" || m.actions) return m;
    const was = now.find((n) => n.from === "bot" && n.text === m.text && n.actions?.length);
    return was ? { ...m, actions: was.actions } : m;
  });

  /* Tapping a quote: up to the question it answers, lit for a moment. */
  const jumpTo = (id) => {
    const el = list.current?.querySelector(`[data-mid="${id}"]`);
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: reduced() ? "auto" : "smooth" });
    el.classList.remove("sb-flash"); void el.offsetWidth; el.classList.add("sb-flash");
    later(() => el.classList.remove("sb-flash"), 1400);
  };

  const open = (say = "") => {
    if (phase !== "closed") { if (say) send(say); return; }
    setHint(false); setUnread(false); ss.set(HINT_KEY, true);
    setPhase("open");
    if (msgs.length) { if (say) later(() => send(say), 300); return; }
    setTyping(true);
    greeting()
      .then((g) => {
        setTyping(false);
        /* They asked for a person earlier; the ticket is the transcript. */
        if (g.agent && g.ticket) {
          /* The ticket's lines carry no buttons; the greeting's stay on offer. */
          setStart(g.chips || []);
          setAgent(true);
          const said = fromTicket(g.ticket);
          setMsgs(said.length ? said : [{ at: Date.now(), from: "bot", text: g.text }]);
          return;
        }
        setStart(g.chips || []);
        push({ from: "bot", text: g.text, chips: g.chips });
        if (say) later(() => send(say), 300);
      })
      .catch((e) => { setTyping(false); offline(e); });
  };

  /* A Help button anywhere opens this chat, even where it is normally hidden. */
  useEffect(() => {
    const go = (e) => { setForced(true); open(e.detail?.text || ""); };
    window.addEventListener("369mart:chat", go);
    return () => window.removeEventListener("369mart:chat", go);
  }); // eslint-disable-line

  /* With the team on it: their replies, as they come. */
  const ended = () => {
    setAgent(false);
    push({ from: "sys", text: "This chat was closed by our team. Ask me anything to start a new one." });
  };
  useEffect(() => {
    if (!agent || phase !== "open") return;
    const t = setInterval(() => {
      ticketNow()
        .then((r) => {
          if (!r?.ticket || r.ticket.closed) { ended(); return; }
          const said = fromTicket(r.ticket);
          setMsgs((now) => (said.length > now.filter((m) => m.from !== "sys").length ? keepButtons(said, now) : now));
        })
        .catch(() => {});
    }, POLL_MS);
    return () => clearInterval(t);
  }, [agent, phase]); // eslint-disable-line
  useLayoutEffect(() => {
    if (phase !== "open" || !panel.current) return;
    const el = panel.current;
    void el.offsetWidth; /* commit the start state so the grow transition runs */
    el.classList.add("sb-in");
    const t = setTimeout(() => input.current?.focus({ preventScroll: true }), 260);
    return () => clearTimeout(t);
  }, [phase]);
  const close = (after) => {
    if (phase !== "open") return;
    panel.current?.classList.remove("sb-in");
    setPhase("closing");
    setTimeout(() => { setPhase("closed"); setForced(false); fab.current?.focus({ preventScroll: true }); after?.(); }, reduced() ? 0 : 240);
  };
  useEffect(() => {
    if (phase !== "open") return;
    const k = (e) => { if (e.key === "Escape") close(); };
    window.addEventListener("keydown", k);
    return () => window.removeEventListener("keydown", k);
  }); // eslint-disable-line
  useEffect(() => { if (hidden && !forced && phase !== "closed") setPhase("closed"); }, [hidden]); // eslint-disable-line

  /* This is where a ticket is really opened - with the conversation so far,
     so the team sees it. Nobody "joins" until a person actually replies. */
  const connectAgent = (about) => {
    const history = msgs.filter((m) => m.from === "me" || m.from === "bot").slice(-20)
      .map((m) => ({ from: m.from, text: m.text }));
    callAgent(about, history)
      .then((r) => {
        setAgent(true);
        const said = fromTicket(r.ticket);
        if (said.length) setMsgs(said); else push({ from: "bot", text: r.reply });
        push({ from: "sys", text: "Waiting for our team", queue: true });
      })
      .catch((e) => offline(e));
  };

  const send = (raw, failedNote) => {
    const q = (raw ?? text).trim();
    if (!q || typing) return;
    /* "Try again" on an unsent message: that note goes, the message is sent again. */
    if (failedNote) setMsgs((l) => l.filter((x) => x !== failedNote));
    setText("");
    push({ from: "me", text: q });
    setTyping(true);
    const answer = agent ? tellAgent(q) : ask(q);
    answer
      .then((r) => {
        setTyping(false);
        if (agent) {
          if (r.closed) { ended(); return; }
          /* While nobody from the team has answered, the bot still answers
             what it knows - with its buttons. */
          if (r.bot?.text) push({ from: "bot", text: r.bot.text, actions: r.bot.actions, chips: r.bot.chips });
          else if (r.reply) push({ from: "bot", text: r.reply });
          return;
        }
        push({ from: "bot", text: r.text, actions: r.actions, chips: r.chips });
        if (r.agent) later(() => connectAgent(q), 400);
      })
      .catch((e) => {
        setTyping(false);
        /* To the team: say plainly it did not go, and offer to send it again. */
        if (agent && e?.status !== 401) {
          setMsgs((l) => { const i = l.map((x) => x.from === "me" && x.text === q).lastIndexOf(true); return i >= 0 ? l.filter((_, k) => k !== i) : l; });
          push({ from: "sys", text: `Message not sent: "${q.length > 60 ? q.slice(0, 57) + "…" : q}"`, retry: q });
          return;
        }
        offline(e);
      });
  };
  const onAction = (a) => (a.go[0] === "login" ? signIn() : close(() => onNav?.(a.go[0], a.go[1] ?? null)));
  const restart = () => {
    /* An open ticket stays open: "new chat" brings the conversation back up. */
    if (agent) {
      ticketNow().then((r) => { if (r?.ticket && !r.ticket.closed) setMsgs(fromTicket(r.ticket)); else ended(); }).catch(() => {});
      return;
    }
    timers.current.forEach(clearTimeout); timers.current = [];
    setAgent(false); setTyping(false); ss.set(CHAT_KEY, null);
    setMsgs([]); setTyping(true);
    greeting()
      .then((g) => { setTyping(false); setStart(g.chips || []); setMsgs([{ at: Date.now(), from: "bot", text: g.text, chips: g.chips }]); })
      .catch((e) => { setTyping(false); setMsgs([]); offline(e); });
  };

  const isOpen = phase !== "closed";
  /* Who is talking: the last person from the team who wrote, if any. */
  const person = [...msgs].reverse().find((m) => m.from === "agent")?.name;
  const lastBot = [...msgs].reverse().find((m) => m.from !== "me" && m.from !== "sys");
  /* Something to tap next, always: the answer's own topics, or else the
     greeting's again. Not while a person from the team is on it. A chat
     saved before `start` was kept finds them on the greeting. */
  const starters = start.length ? start : msgs.find((m) => m.from === "bot" && m.chips?.length)?.chips || [];
  /* In the queue but nobody from the team has written yet: the bot is still
     answering, so the topics stay - all but asking for a person again. */
  const teamOn = agent && msgs.some((m) => m.from === "agent");
  const offered = lastBot?.chips?.length ? lastBot.chips : starters;
  const nextChips = typing || teamOn ? null : agent ? offered.filter((c) => !/\bagent\b/i.test(c)) : offered;

  return (
    <div className={"sb" + (hidden && !forced ? " sb-hidden" : "")}>
      <div className={"sb-dock sb-lift" + lift + (isOpen ? " sb-under" : "")}>
        {hint && !isOpen && (
          <div className="sb-hint">
            <button className="sb-hint-main" onClick={open}><b>Hi! Need help?</b><span>Ask {BOT_NAME} about orders, refunds or delivery</span></button>
            <button className="sb-hint-x" aria-label="Dismiss" onClick={() => { setHint(false); ss.set(HINT_KEY, true); }}><Icon n="x" size={12} /></button>
          </div>
        )}
        <button ref={fab} className={"sb-fab" + (wave ? " sb-wave" : "")} onClick={open}
          aria-label={unread ? "Chat with support, 1 new message" : "Chat with support"} aria-haspopup="dialog" aria-expanded={isOpen} tabIndex={hidden ? -1 : 0}>
          <span className="sb-bob"><BotFace /></span>
          {unread && <em className="sb-dot">1</em>}
        </button>
      </div>

      {isOpen && (
        <>
          <div className="sb-back" onClick={() => close()} />
          <section ref={panel} className="sb-panel" role="dialog" aria-modal="false" aria-label={`${shopName} support chat`}>
            <header className="sb-head">
              <span className={"sb-head-ava" + (agent && person ? " sb-is-agent" : "")}>{agent && person ? person[0] : <BotFace />}<i /></span>
              <span className="sb-head-txt">
                <b>{shopName} Support</b>
                <small key={agent ? "a" : "b"}>{agent ? (person ? `${person} · ${shopName} team` : "Waiting for our team") : `${BOT_NAME} · replies instantly`}</small>
              </span>
              <button className="sb-hbtn" onClick={restart} aria-label="Start a new chat" title="New chat"><Icon n="reorder" size={17} /></button>
              <button className="sb-hbtn" onClick={() => close()} aria-label="Close chat"><Icon n="chev" size={20} /></button>
            </header>
            <div className="sb-list" ref={list} aria-live="polite">
              <p className="sb-day">Today</p>
              {msgs.map((m, i) => <Msg key={`${i}-${m.at}`} m={m} chips={m === lastBot ? nextChips : null} onChip={send} onAction={onAction} onQuote={jumpTo} />)}
              {typing && (
                <div className="sb-msg sb-bot sb-typing-row">
                  <span className="sb-ava"><BotFace /></span>
                  <p className="sb-typing" aria-label="Typing"><i /><i /><i /></p>
                </div>
              )}
            </div>
            {agent && !teamOn && (
              <div className="sb-waitbar" role="status">
                <i className="sb-qbar"><em /></i>
                <span>Waiting for our team · your question stays in the queue</span>
              </div>
            )}
            <form className="sb-send" onSubmit={(e) => { e.preventDefault(); send(); }}>
              <input ref={input} value={text} onChange={(e) => setText(e.target.value)} placeholder={agent ? (person ? `Message ${person}` : "Message our team") : "Type your question"} aria-label="Message" maxLength={300} />
              <button type="submit" className={text.trim() ? "sb-ready" : ""} disabled={!text.trim() || typing} aria-label="Send"><Icon n="right" size={18} /></button>
            </form>
            <p className="sb-foot"><Icon n="lock" size={11} />{agent ? "Kept with your support ticket" : "Chats are saved for this visit only"}</p>
          </section>
        </>
      )}
    </div>
  );
}
