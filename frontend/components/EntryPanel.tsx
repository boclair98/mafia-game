"use client";

import { useEffect, useRef, useState, type FormEvent, type ReactNode } from "react";
import { ArrowRight, RotateCcw, Wifi, WifiOff, X } from "lucide-react";

export type Route = "first" | "solo" | "party" | "join";
const routes = {
  first: ["첫 사건 시작", "AI 3명과 함께 단계별 안내를 따라가세요."],
  solo: ["혼자 수사", "AI 7명과 한 판을 진행합니다."],
  party: ["친구 방 만들기", "방을 만든 뒤 링크로 친구를 초대하세요. 4~12명이 함께할 수 있어요."],
  join: ["코드로 참가", "친구에게 받은 방 코드나 초대 링크를 입력하세요."],
};

export function normalizeRoom(input: string) {
  return input.trim().toLowerCase();
}

function pastedRoom(input: string) {
  try {
    const url = new URL(input.trim());
    if (url.searchParams.has("room")) return url.searchParams.get("room") ?? "";
  } catch { /* Plain room code. */ }
  return input;
}

export function validateEntry(route: Route, nick: string, input: string, member = false) {
  const name = nick.trim().normalize("NFC");
  const room = normalizeRoom(input);
  const invalidName = member ? "" : !name ? "공백 외에 이름을 입력해 주세요."
    : [...name].length > 16 ? "이름을 16자 이내로 줄여 주세요."
    : /[^0-9A-Za-z가-힣ㄱ-ㅎㅏ-ㅣ _.-]/.test(name) ? "한글, 영문, 숫자, 공백과 _ . - 만 사용할 수 있어요." : "";
  const invalidRoom = !/^[a-z0-9][a-z0-9-]{0,31}$/.test(room)
    ? "영문 또는 숫자로 시작하고 영문, 숫자, 붙임표(-)로 1~32자를 입력하세요."
    : route === "party" && /^(first|solo)-/.test(room) ? "친구 방은 first- 또는 solo-로 시작할 수 없어요."
    : (route === "first" || route === "solo") && !room.startsWith(route + "-") ? "개인 방 코드는 " + route + "-로 시작해야 해요." : "";
  return { name, room, invalidName, invalidRoom };
}

export default function EntryPanel({
  route, nick, member, code, accepted, error, status, retry, onName, onCode, onNew, onLegal, onConsent, onSubmit, onClose, install,
}: {
  route: Route; nick: string; member: boolean; code: string; accepted: boolean; error: string;
  status: string; retry: () => void; onName: (name: string) => void; onCode: (value: string) => void;
  onNew: () => void; onLegal: (page: "terms" | "community" | "privacy") => void; onConsent: (checked: boolean) => void;
  onSubmit: (event: FormEvent) => void; onClose: () => void; install: ReactNode;
}) {
  const [composing, setComposing] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const ai = route === "solo" || route === "first";
  const [title, copy] = routes[route];
  const { name, invalidName, invalidRoom } = validateEntry(route, nick, code, member);
  const serverName = error.includes("이름") ? error : "";
  const nameError = composing ? "" : serverName || (nick && invalidName);
  const codeError = (code && invalidRoom) || (serverName ? "" : error);
  const reason = invalidName ? "이름을 확인해 주세요." : invalidRoom ? "방 코드를 확인해 주세요."
    : !accepted ? "필수 항목에 동의하면 계속할 수 있어요." : "";

  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    function resize() {
      if (!viewport || !panel.current) return;
      panel.current.style.height = viewport.height + "px";
      panel.current.style.top = viewport.offsetTop + "px";
      if (panel.current.contains(document.activeElement)) document.activeElement?.scrollIntoView({block: "nearest"});
    }
    resize();
    viewport.addEventListener("resize", resize);
    return () => viewport.removeEventListener("resize", resize);
  }, []);

  const field = <div className="entry-field">
    <label htmlFor="entry-code">{route === "join" ? "초대받은 방 코드" : "방 코드"}</label>
    <div className="room-field">
      <input id="entry-code" type="text" autoCapitalize="none" spellCheck={false} autoComplete="off"
        value={code} onChange={e => onCode(route === "join" ? pastedRoom(e.target.value) : e.target.value)}
        onBlur={() => { if (normalizeRoom(code) !== code) onCode(normalizeRoom(code)); }} placeholder="방 코드 또는 초대 링크"
        aria-invalid={Boolean(codeError)} aria-describedby="join-room-help" />
      {route !== "join" && <button type="button" onClick={onNew} aria-label="새 방 코드 만들기" title="새 방 코드 만들기"><RotateCcw size={18}/></button>}
    </div>
    <small id="join-room-help" role={codeError ? "alert" : undefined}>
      {codeError || (ai ? "이 코드는 개인 방을 구분할 때만 씁니다." : "영문·숫자·붙임표 1~32자 · 대소문자 구분 없음")}
    </small>
  </div>;

  return <div ref={panel} className="entry-layer" role="dialog" aria-modal="true" aria-labelledby="entry-title"
    onMouseDown={e => { if (e.target === e.currentTarget) onClose(); }}>
    <section className="entry-panel">
      <header>
        <span role="status">{status.includes("실패") ? <WifiOff size={16} /> : <Wifi size={16} />}{status}</span>
        {status.includes("실패") && <button type="button" onClick={retry}>다시 확인</button>}
        <button type="button" aria-label="입장 패널 닫기" onClick={onClose}><X size={22}/></button>
      </header>
      <h2 id="entry-title">{title}</h2>
      <p>{copy}</p>
      <form onSubmit={e => { if (composing) e.preventDefault(); else onSubmit(e); }}>
        <div className="entry-field">
          <label htmlFor="landing-nick">닉네임 <span>{member ? "로그인 계정" : [...name].length + "/16"}</span></label>
          <input id="landing-nick" value={nick} readOnly={member} placeholder="게임에서 불릴 이름" autoComplete="nickname"
            onCompositionStart={() => setComposing(true)} onCompositionEnd={() => setComposing(false)}
            onKeyDown={e => { if (e.key === "Enter" && (e.nativeEvent.isComposing || e.keyCode === 229)) e.preventDefault(); }}
            onChange={e => onName(e.target.value)} aria-invalid={Boolean(nameError)} aria-describedby={nameError ? "nick-error" : undefined} />
          {nameError && <small id="nick-error" role="alert">{nameError}</small>}
        </div>
        {ai ? <details open={Boolean(codeError) || undefined}><summary>개인 방 코드 설정</summary>{field}</details> : field}
        <div className="entry-consent">
          <p>만 14세 이상만 참여할 수 있습니다.</p>
          <label className="terms-check"><input type="checkbox" checked={accepted} onChange={e => onConsent(e.target.checked)}/>
            <span>이용약관과 커뮤니티 규칙에 동의합니다 (필수)</span></label>
          <div><button type="button" onClick={() => onLegal("terms")}>이용약관</button>
            <button type="button" onClick={() => onLegal("community")}>커뮤니티 가이드</button>
            <button type="button" onClick={() => onLegal("privacy")}>개인정보</button></div>
        </div>
        <button type="submit" className="join-enter-button" disabled={!!reason || composing} aria-describedby="entry-reason">
          {route === "party" ? "방 만들기" : title}<ArrowRight size={19}/>
        </button>
        <small id="entry-reason" aria-live="polite">{reason}</small>
      </form>
      {install}
    </section>
  </div>;
}
