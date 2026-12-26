import type { GameState } from "@/lib/game";

export function victoryReason(game: GameState) {
  if (game.winner === "trickster") return "광대가 최종 판결로 처형되어 혼자 승리했습니다.";
  if (game.winner === "citizen") return "마지막 마피아가 탈락해 시민 팀이 승리했습니다.";
  const survivors = game.players.filter((p) => p.alive && p.role !== "spectator");
  const mafia = survivors.filter((p) => p.role === "mafia").length;
  return `마피아 ${mafia}명이 나머지 생존자 ${survivors.length - mafia}명 이상이 되어 승리했습니다.`;
}

export function decisionSummary(game: GameState) {
  const { phase, me, players } = game;
  if (!me.alive || me.role === "spectator") return null;
  if (phase === "verdict" && game.accused_id !== me.id) {
    return me.judgement == null ? "판결 미제출" : `${me.judgement ? "처형" : "석방"} 제출 완료`;
  }
  const night = phase === "night" && ["doctor", "bodyguard", "mafia", "detective"].includes(me.role);
  if (!night && phase !== "vote") return null;
  const id = night ? me.action_target : me.vote_target;
  if (!id) return night ? "밤 행동 미제출" : "지목 미제출";
  if (id === "skip") return "기권 제출 완료";
  return `${players.find((player) => player.id === id)?.n ?? "대상"} · ${night ? "밤 행동" : "지목"} 제출 완료`;
}

export function MatchReview({ game }: { game: GameState }) {
  if (game.phase !== "gameover") return null;
  return (
    <section className="match-review" aria-label="사건 복기">
      <h2>{game.winner === "mafia" ? "마피아 팀 승리" : game.winner === "trickster" ? "광대 단독 승리" : "시민 팀 승리"}</h2>
      <p>{victoryReason(game)}</p>
      {Array.from({ length: game.round }, (_, index) => index + 1).map((round) => {
        const night = game.night_replay.find((entry) => entry.round === round);
        const clues = game.clues.filter((entry) => entry.round === round);
        const claims = game.claims.filter((entry) => entry.round === round);
        const votes = game.moments.filter((entry) => entry.round === round && ["vote", "accused", "execution", "spared"].includes(entry.kind));
        return (
          <details key={round} open={round === game.round}>
            <summary>{round}일차 · 단서 {clues.length}건 · 진술 {claims.length}건</summary>
            {night && <p><b>밤의 결과</b> {night.detail}</p>}
            {clues.map((clue) => <p key={clue.id}><b>공개 단서 · {clue.title}</b> {clue.detail}</p>)}
            {claims.map((claim) => <p key={claim.id}><b>{claim.speaker}의 진술</b> {claim.text}</p>)}
            {votes.map((vote) => <p key={vote.id}><b>{["vote", "accused"].includes(vote.kind) ? "지목" : "판결"}</b> {vote.text}</p>)}
          </details>
        );
      })}
    </section>
  );
}
