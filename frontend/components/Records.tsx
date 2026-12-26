"use client";

import { Award, BookOpen, Check, ChevronRight, LockKeyhole, Sparkles, Trophy, X } from "lucide-react";
import { useEffect, useState } from "react";
import { fetchLeaderboard, fetchPassport } from "@/lib/api";
import { signInHref, type MeState } from "@/lib/identity";
import { GUEST_LIMIT, GUEST_RECORD, parseGuestRecord } from "@/lib/guestRecord";

type Props = {
  identity: MeState;
  result?: boolean;
  guestSeat?: boolean;
  onClose: () => void;
};

function loginFor(view: "ranking" | "passport") {
  const params = new URLSearchParams(location.search);
  // Returning to a live seat takes precedence over opening a record from home.
  return signInHref(params.has("room") ? undefined : "/?view=" + view);
}

// Read only while open. Re-check after the server's first settlement retry and
// leaderboard cache expiry, without allowing an older request to replace a newer one.
function useRecord<T>(load: () => Promise<T | null>, enabled: boolean, result?: boolean) {
  const [value, setValue] = useState<T | null>();
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    let active = true;
    let timer: number | undefined;
    const read = async (refresh: boolean) => {
      const data = await load().catch(() => null);
      if (!active) return;
      if (!refresh || data !== null) setValue(data);
      if (result && !refresh && data !== null) {
        timer = window.setTimeout(() => void read(true), 6000);
      }
    };
    void read(false);
    return () => { active = false; window.clearTimeout(timer); };
  }, [enabled, load, attempt, result]);
  return { value, retry: () => { setValue(undefined); setAttempt(count => count + 1); } };
}

function readGuestStats() {
  try {
    const rows = parseGuestRecord(localStorage.getItem(GUEST_RECORD));
    return { games: rows.length, wins: rows.filter(item => item.won).length };
  } catch { return null; }
}

function GuestPassport() {
  const [stats, setStats] = useState(readGuestStats);
  useEffect(() => {
    const read = () => setStats(readGuestStats());
    const unavailable = () => setStats(null);
    window.addEventListener("storage", read);
    window.addEventListener(GUEST_RECORD, read);
    window.addEventListener(GUEST_RECORD + ":unavailable", unavailable);
    return () => {
      window.removeEventListener("storage", read);
      window.removeEventListener(GUEST_RECORD, read);
      window.removeEventListener(GUEST_RECORD + ":unavailable", unavailable);
    };
  }, []);
  return (
    <div className="passport-gate">
      <h3>이 기기의 게스트 기록</h3>
      {stats ? (
        <div className="guest-results">
          <span>완주 <b>{stats.games}판</b></span>
          <span>승리 <b>{stats.wins}판</b></span>
        </div>
      ) : <p role="alert">기기 저장 공간을 확인해 주세요. 전적을 저장하거나 읽을 수 없습니다.</p>}
      <p>최근 {GUEST_LIMIT}판까지 이 브라우저에만 남습니다. 로그인 전에 시작한 경기는 계정으로 옮길 수 없습니다.</p>
      <a className="primary-button" href={loginFor("passport")}>로그인하고 패스포트 열기 <ChevronRight size={16} /></a>
    </div>
  );
}

export function RankingModal({ identity, result, onClose }: Props) {
  const { value: entries, retry } = useRecord(fetchLeaderboard, true, result);
  return (
    <div className="ranking-backdrop" role="dialog" aria-modal="true" aria-label="명예의 전당">
      <section className="ranking-modal">
        <button className="ranking-close" onClick={onClose} aria-label="랭킹 닫기"><X size={19} /></button>
        <header><Trophy size={28} /><span>BLACK MIDNIGHT / SEASON RANKING</span><h2>명예의 전당</h2><p>로그인한 수사관의 최고 점수 상위 10명을 보여줍니다.</p></header>
        <div className="ranking-list">{entries === undefined && <p role="status">랭킹을 불러오는 중…</p>}{entries === null && <p role="alert">랭킹을 불러오지 못했습니다. <button className="records-retry" onClick={retry}>다시 조회</button></p>}{entries?.length === 0 && <div className="ranking-empty">아직 기록된 요원이 없습니다.<br />첫 번째 사건을 해결해 이름을 남겨보세요.</div>}{entries?.slice(0, 10).map((entry, index) => <div className={index < 3 ? `podium rank-${index + 1}` : ""} key={`${entry.name}-${index}`}><b>{String(index + 1).padStart(2, "0")}</b><span><strong>{entry.name}</strong><small>{new Date(entry.updated_at).toLocaleDateString("ko-KR")} 갱신</small></span><em>{entry.best_score} PTS</em></div>)}</div>
        {identity === null && <a className="ranking-signin" href={loginFor("ranking")}>로그인하고 내 최고 점수 기록하기</a>}
      </section>
    </div>
  );
}

export function PassportModal({ identity, result, guestSeat, onClose }: Props) {
  const { value: passport, retry } = useRecord(fetchPassport, Boolean(identity?.coders_id), result);
  const investigator = passport?.investigator;
  const atCap = investigator?.next_level_xp === 0;
  const xpPercent = atCap ? 100 : investigator
    ? Math.min(100, Math.round((investigator.level_xp / Math.max(1, investigator.next_level_xp)) * 100))
    : 0;
  const winnerLabel = (winner: string) => winner === "mafia" ? "마피아 팀" : winner === "trickster" ? "광대 단독" : winner === "citizen" ? "시민 팀" : "미정";
  const modeLabel = (mode: string) => mode === "first" ? "첫 사건" : mode === "solo" ? "AI 수사" : "친구와 함께";
  return (
    <div className="passport-backdrop" role="dialog" aria-modal="true" aria-label="수사관 패스포트" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="passport-modal">
        <button className="passport-close" type="button" onClick={onClose} aria-label="패스포트 닫기"><X size={19} /></button>
        <header className="passport-header">
          <div className="passport-header-icon"><Award size={24} /></div>
          <div><span>BLACK MIDNIGHT / INVESTIGATOR ID</span><h2>수사관 패스포트</h2><p>{identity ? "경기 점수(최대 250)에 승리 50, 장면 복원 67점 이상 20, 소셜 행동 10을 더해 판당 20~300 XP를 받습니다." : "로그인하고 경기를 시작하면 XP와 배지, 최고 점수가 계정에 저장됩니다."}</p></div>
        </header>
        {identity === undefined || (identity && passport === undefined) ? (
          <div className="passport-loading" role="status"><Sparkles size={20} />패스포트 기록을 불러오는 중…</div>
        ) : !identity ? (
          <GuestPassport />
        ) : !passport || !investigator ? (
          <div className="passport-loading" role="alert">기록 조회에 실패했습니다. <button className="records-retry" onClick={retry}>다시 조회</button></div>
        ) : (
          <div className="passport-body">
            {guestSeat ? <p className="settlement-note">이번 판은 게스트로 시작했습니다. 다음 판부터 계정에 기록됩니다.</p> :
              result && <p className="settlement-note">방금 끝난 경기는 정산 후 표시됩니다. <button className="records-retry" onClick={retry}>다시 조회</button></p>}
            <section className="passport-hero">
              <div className="passport-rank-mark"><small>FIELD RANK</small><b>{String(investigator.level).padStart(2, "0")}</b><span>LV</span></div>
              <div className="passport-hero-copy">
                <span>수사관 {investigator.display_name}</span>
                <h3>레벨 {investigator.level} · {investigator.current_streak > 0 ? `${investigator.current_streak}일 연속 출석` :
                  investigator.cases_played ? "오늘의 첫 사건을 시작하세요" : "첫 사건을 기다리는 중"}</h3>
                <p>{atCap ? "최고 레벨 달성" : `다음 레벨까지 ${Math.max(0, investigator.next_level_xp - investigator.level_xp)} XP`}</p>
                <div className="passport-xp-bar"><i style={{ width: `${xpPercent}%` }} /></div>
                <small>{atCap ? `누적 ${investigator.xp}` : `${investigator.level_xp} / ${investigator.next_level_xp}`} XP</small>
              </div>
            </section>
            <div className="passport-stats">
              <div><small>완주 사건</small><b>{investigator.cases_played}</b><span>끝까지 닫은 파일</span></div>
              <div><small>승리 사건</small><b>{investigator.cases_won}</b><span>승률 {investigator.cases_played ? Math.round((investigator.cases_won / investigator.cases_played) * 100) : 0}%</span></div>
              <div><small>최고 점수</small><b>{investigator.best_score}</b><span>명예의 전당 기준</span></div>
              <div><small>최장 출석</small><b>{investigator.best_streak}일</b><span>다시 돌아온 기록</span></div>
            </div>
            <section className="passport-section passport-missions"><div className="passport-section-heading"><span><Sparkles size={15} />TODAY&apos;S CASEWORK</span><small>매일 00:00 UTC 갱신</small></div><h3>오늘의 사건 목표</h3><div className="passport-mission-list">{passport.daily_missions.map((mission) => <article key={mission.id} className={mission.complete ? "complete" : ""}><span className="passport-mission-check">{mission.complete ? <Check size={15} /> : <span>{mission.progress}/{mission.target}</span>}</span><div><b>{mission.title}</b><p>{mission.copy}</p></div><em>{mission.complete ? "완료" : `${mission.progress}/${mission.target}`}</em></article>)}</div></section>
            <section className="passport-section"><div className="passport-section-heading"><span><Award size={15} />BADGE CASE</span><small>{passport.badges.filter((badge) => badge.unlocked).length}/{passport.badges.length} 해금</small></div><h3>수사 배지</h3><div className="passport-badges">{passport.badges.map((badge) => <article key={badge.id} className={badge.unlocked ? "unlocked" : "locked"}>{badge.unlocked ? <Award size={18} /> : <LockKeyhole size={17} />}<div><b>{badge.title}</b><p>{badge.copy}</p></div></article>)}</div></section>
            <section className="passport-section passport-recent"><div className="passport-section-heading"><span><BookOpen size={15} />CASE ARCHIVE</span><small>최근 {passport.recent_cases.length}건</small></div><h3>최근 사건 기록</h3>{passport.recent_cases.length === 0 ? <div className="passport-empty"><BookOpen size={22} /><p>아직 닫힌 사건 파일이 없습니다.<br />첫 사건을 완주하면 이곳에 기록됩니다.</p></div> : <div className="passport-case-list">{passport.recent_cases.map((run) => <article key={run.id}><div className="passport-case-grade">{run.grade}</div><div className="passport-case-copy"><b>{run.case_title}</b><span>{run.case_code} · {modeLabel(run.mode)} · {new Date(run.completed_at).toLocaleDateString("ko-KR")}</span></div><div className="passport-case-score"><b>{run.score} PTS</b><small>{winnerLabel(run.winner)} · +{run.xp_earned} XP</small></div></article>)}</div>}</section>
            <p className="passport-footnote"><LockKeyhole size={13} />랭킹에는 최고 점수와 회원 이름이 공개됩니다. XP와 배지는 배역이나 승패에 영향을 주지 않습니다.</p>
          </div>
        )}
      </section>
    </div>
  );
}
