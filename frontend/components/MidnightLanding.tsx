"use client";

import { ArrowDown, ArrowUpRight, Award, BookOpen, Bot, Link2, ShieldCheck, ChevronRight, Fingerprint, Gavel, Headphones, Moon, Search, Settings, ShieldQuestion, Users } from "lucide-react";
import { memo, useState } from "react";
import "./midnight-landing.css";

type Props = {
  players: number | null;
  statusFailed: boolean;
  onPlay: (mode: "party" | "solo" | "first") => void;
  onJoin: () => void;
  onGuide: () => void;
  onRanking: () => void;
  onPassport: () => void;
  onSettings: () => void;
};

const roles = [
  { name: "마피아", label: "거짓말로 살아남는 자", side: "MAFIA", face: 2, icon: Moon, text: "밤에는 한 사람을 습격하고, 낮에는 가장 믿을 만한 시민이 되세요.", goal: "살아 있는 마피아가 나머지 생존자 수 이상이 되기" },
  { name: "탐정", label: "침묵 속에서 진실을 찾는 자", side: "CITIZEN", face: 5, icon: Search, text: "매일 밤 한 사람이 마피아인지 확인합니다. 진실을 언제 공개할지는 당신의 선택입니다.", goal: "조사 결과와 토론으로 마피아 전원 검거" },
  { name: "의사", label: "어둠 속에서 누군가를 지키는 자", side: "CITIZEN", face: 7, icon: Headphones, text: "매일 밤 한 사람을 치료합니다. 당신의 선택이 다음 날의 증언을 살릴 수 있습니다.", goal: "시민을 보호하며 마피아 전원 검거" },
  { name: "광대", label: "의심받기를 원하는 자", side: "NEUTRAL", face: 10, icon: ShieldQuestion, text: "6인 이상에서 등장합니다. 처형당하는 순간 단독 승리합니다. 의심을 사되, 밤의 표적이 되어서는 안 됩니다.", goal: "시민의 최종 판결로 자신이 처형되기" },
  { name: "경호원", label: "대신 희생하는 자", side: "CITIZEN", face: 4, icon: ShieldCheck, text: "9인 이상에서 등장합니다. 밤에 다른 한 사람을 경호하고, 그 사람이 습격당하면 대신 희생됩니다.", goal: "마피아 전원 검거" },
  { name: "시민", label: "증언의 모순을 찾는 자", side: "CITIZEN", face: 3, icon: Users, text: "밤에는 단서를 기다리고 낮에는 진술을 비교하세요. 의심스러운 사람을 지목하고 판결에 참여합니다.", goal: "마피아 전원 검거" },
] as const;

export default memo(function MidnightLanding({ players, statusFailed, onPlay, onJoin, onGuide, onRanking, onPassport, onSettings }: Props) {
  const [selectedRole, setSelectedRole] = useState(0);
  const role = roles[selectedRole];
  const RoleIcon = role.icon;
  return <div className="midnight-home">
    <header className="midnight-nav">
      <a className="midnight-brand" href="#"><Fingerprint size={29} strokeWidth={1.2} /><span><b>검은 자정</b><small>BLACK MIDNIGHT</small></span></a>
      <nav aria-label="게임 안내"><a href="#case-world">게임 소개</a><button onClick={onRanking}>명예의 전당</button></nav>
      <div className="midnight-nav-end"><span className="midnight-live" role="status"><i />{statusFailed ? "인원 조회 실패" : players === null ? "인원 확인 중" : `${players}명 접속`}</span><button className="midnight-icon" onClick={onPassport} aria-label="수사관 패스포트"><Award size={19} /></button><button className="midnight-icon" onClick={onSettings} aria-label="설정과 운영 정책"><Settings size={19} /></button></div>
    </header>

    <section className="midnight-hero" aria-labelledby="midnight-title">
      <picture className="midnight-scene"><source media="(max-width: 600px)" srcSet="/case-room-mobile.webp" /><img src="/case-room-wide.webp" alt="빗소리가 들리는 저택, 증거가 흩어진 수사실" fetchPriority="high" /></picture>
      <div className="midnight-hero-shade" aria-hidden="true" />
      <div className="midnight-hero-content">
        <div className="midnight-eyebrow"><span /> 실시간 마피아 게임</div>
        <h1 id="midnight-title">이 방 안에,<br /><em>범인이 있다.</em></h1>
        <p className="midnight-hero-copy">밤의 단서와 낮의 증언을 맞춰 보세요.<br />누구를 살릴지는 당신의 한 표에 달렸습니다.</p>
        <div className="case-paths" role="group" aria-label="플레이 방식">
          <button onClick={() => onPlay("first")}><Fingerprint /><span>첫 사건 시작<small>AI 3명 · 단계별 안내</small></span></button>
          <button onClick={() => onPlay("solo")}><Bot /><span>혼자 수사<small>AI 7명 · 한 판</small></span></button>
          <button onClick={() => onPlay("party")}><Users /><span>친구 방 만들기<small>4~12인 · 링크 초대</small></span></button>
          <button onClick={onJoin}><Link2 /><span>코드로 참가<small>초대받은 친구</small></span></button>
        </div>
        <button className="midnight-guide" onClick={onGuide}><BookOpen size={18} />플레이 가이드</button>
      </div>
      <div className="midnight-scene-label"><span>BLACK MIDNIGHT / CRIME SCENE</span><b>아무도 이 방을 떠날 수 없다.</b><i /></div>
      <a className="midnight-scroll" href="#case-world"><ArrowDown size={15} />게임 소개</a>
    </section>

    <section className="midnight-file" id="case-world">
      <div className="midnight-section-heading"><span>HOW THE NIGHT UNFOLDS</span><h2>말은 거짓말을 해도,<br />기록은 남습니다.</h2><p>밤의 행동부터 마지막 판결까지.<br />흩어진 증거를 연결하는 건 당신입니다.</p></div>
      <div className="midnight-flow">{[
        { icon: Moon, title: "밤, 정체가 움직인다", copy: "비밀리에 능력을 선택하세요. 누군가는 지키고, 누군가는 흔적을 남깁니다.", tag: "NIGHT" },
        { icon: Search, title: "새벽, 단서가 도착한다", copy: "실제 사건에서 나온 단서와 개인 조사 결과. 사실과 주장을 구분하세요.", tag: "EVIDENCE" },
        { icon: Users, title: "낮, 진술을 대조한다", copy: "말을 듣고 질문하세요. 어젯밤의 행동과 오늘의 알리바이가 맞아떨어지나요?", tag: "TESTIMONY" },
        { icon: Gavel, title: "판결, 선택에 책임진다", copy: "피고를 지목하고 최후 변론을 들은 뒤, 처형 또는 석방을 결정하세요.", tag: "VERDICT" },
      ].map((step, i) => <article key={step.tag}><div><span>0{i + 1}</span><step.icon size={22} strokeWidth={1.4} /></div><small>{step.tag}</small><h3>{step.title}</h3><p>{step.copy}</p></article>)}</div>
    </section>

    <section className="midnight-roles">
      <div className="midnight-section-heading"><span>TRUST IS A DANGEROUS THING</span><h2>당신은 누구의 편입니까?</h2><p>전체 역할 6종 · 첫 사건은 마피아, 탐정, 의사, 시민이 한 명씩 맡습니다.<br />일반 경기에서는 6인부터 광대, 7인부터 두 번째 마피아, 9인부터 경호원이 등장합니다.</p></div>
      <div className="midnight-role-layout"><div className="midnight-role-list" role="group" aria-label="역할 안내">{roles.map((item, i) => <button key={item.name} onClick={() => setSelectedRole(i)} aria-pressed={selectedRole === i} className={selectedRole === i ? "active" : ""}><span className={`avatar-photo avatar-${item.face}`} /><span><small>{item.side}</small><b>{item.name}</b></span><ChevronRight size={17} /></button>)}</div><article className="midnight-role-detail"><span className="role-detail-kicker"><RoleIcon size={17} />봉인된 역할 파일</span><h3>{role.name}<small>{role.label}</small></h3><p>{role.text}</p><div><span>승리 조건</span><b>{role.goal}</b></div><span className="role-private"><Fingerprint size={16} />경기 중 조사 결과는 본인만 확인합니다. 마피아끼리는 팀을 압니다.</span><button className="midnight-primary" onClick={() => onPlay("first")}>첫 사건 시작<ArrowUpRight size={17} /></button></article></div>
    </section>

    <footer className="midnight-footer"><div><Fingerprint size={24} /><span>검은 자정<small>BLACK MIDNIGHT</small></span></div><p>누군가는 진실을. 누군가는 완벽한 거짓말을.</p><button onClick={onPassport}>수사관 패스포트<ArrowUpRight size={16} /></button><button onClick={onRanking}>명예의 전당</button><button onClick={onSettings}>설정·운영 정책</button></footer>
  </div>;
});
