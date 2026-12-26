"use client";

import {
  Activity, Award, Ban, Bot, BookOpen, Check, ChevronLeft, ChevronRight, Clipboard, Crosshair, Download, Eye, FileText, Film, Flag, Gavel,
  Headphones, HeartPulse, Link2, LockKeyhole, MessageCircle, Mic, MicOff, Moon, PhoneOff, Radio, RotateCcw, Search, Send, Siren,
  Settings, Share2, ShieldCheck, ShieldQuestion, Skull, Smartphone, Sparkles,
  TimerReset, Trophy, UserPlus, Users, Volume2, Vote, X,
} from "lucide-react";
import { FormEvent, useCallback, useEffect, useMemo, useRef, useState } from "react";
import "./game-refinement.css";
import "./case-table.css";
import "./match.css";
import { decisionSummary, MatchReview, victoryReason } from "@/components/MatchReview";

import EntryPanel, { normalizeRoom, validateEntry, type Route } from "@/components/EntryPanel";
import "./entry.css";
import MidnightLanding from "@/components/MidnightLanding";
import CrossExaminationPanel, { type CommandFailure } from "@/components/CrossExaminationPanel";
import FirstCaseCoach from "@/components/FirstCaseCoach";

import type { GameState, PlayerState, Role, WelcomeMsg } from "@/lib/game";
import { fetchGameStatus, fetchLeaderboard, fetchPassport, type GameStatus, type LeaderboardEntry, type Passport } from "@/lib/api";
import { signInHref, useMe } from "@/lib/identity";
import { getActiveChapter, getCaseNarrative, getEndingLine, getNarrativeLine, type CaseNarrative } from "@/lib/narrative";
import { VoiceRoom, type VoiceSignal, type VoiceConfiguration, type VoiceConnection } from "@/lib/voice";
import { type ConnStatus, GameSocket, gameSocketUrl } from "@/lib/ws";

const ROLE_META: Record<Role, { name: string; icon: typeof Skull; copy: string; color: string; goal: string; power: string; cover: string }> = {
  mafia: { name: "마피아", icon: Skull, copy: "밤마다 한 명을 습격하세요. 동료와 비밀 대화를 나눌 수 있습니다.", color: "crimson", goal: "생존 마피아가 나머지 생존자 수 이상이면 승리", power: "야간 습격 · 비밀 채팅", cover: "낮에는 시민 역할의 행동을 구체적으로 설명하세요." },
  doctor: { name: "의사", icon: HeartPulse, copy: "매일 밤 한 명을 치료해 마피아의 습격에서 구하세요.", color: "emerald", goal: "핵심 시민을 살려 마피아 전원 검거", power: "매일 밤 1명 치료", cover: "정체 공개는 마피아의 표적이 될 수 있습니다." },
  detective: { name: "탐정", icon: Eye, copy: "매일 밤 한 명을 조사해 마피아인지 확인하세요.", color: "violet", goal: "조사 기록으로 마피아 전원 검거", power: "매일 밤 1명 신원 조사", cover: "확실한 증거가 생길 때까지 조사 결과를 아끼세요." },
  bodyguard: { name: "경호원", icon: ShieldCheck, copy: "한 명을 경호하세요. 습격받으면 당신이 대신 희생됩니다.", color: "sky", goal: "핵심 시민을 지키며 마피아 전원 검거", power: "야간 대리 희생 경호", cover: "누가 중요 인물인지 말하지 말고 조용히 보호하세요." },
  trickster: { name: "광대", icon: Sparkles, copy: "어느 팀에도 속하지 않습니다. 시민 투표로 처형되면 즉시 단독 승리합니다.", color: "pink", goal: "시민 투표에서 자신이 처형되도록 유도", power: "처형 즉시 단독 승리", cover: "너무 노골적인 거짓말은 오히려 표를 잃습니다." },
  citizen: { name: "시민", icon: ShieldQuestion, copy: "토론과 투표로 숨어 있는 마피아를 모두 찾아내세요.", color: "amber", goal: "토론과 투표로 마피아 전원 검거", power: "질문 · 기록 · 시민 투표", cover: "이전 발언과 야간 행동의 모순을 찾아내세요." },
  spectator: { name: "관전자", icon: Eye, copy: "이미 진행 중인 게임입니다. 다음 판을 기다리며 지켜보세요.", color: "slate", goal: "사건의 흐름을 관찰하고 다음 판 준비", power: "전체 진행 관전", cover: "사건 기록에서 결정적인 전환점을 찾아보세요." },
};

type InstallPromptEvent = Event & {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: "accepted" | "dismissed" }>;
};

type LocalStats = { games: number; wins: number; streak: number };
type LegalPage = "terms" | "privacy" | "community";
type JoinMode = Exclude<Route, "join">;
const DRAFT_KEY = "black-midnight:entry-v2";
const SEAT_KEY = "black-midnight:active-room";
const admissionErrors = {
  seat_unauthorized: "다른 계정의 좌석입니다. 플레이하던 계정으로 다시 로그인하세요.",
  room_not_found: "이 코드를 사용하는 방이 없습니다. 초대 코드나 링크를 확인해 주세요.",
  session_replaced: "다른 탭에서 이 사건을 열었습니다. 최신 탭에서 이어가거나 여기에서 다시 참가하세요.",
  room_full: "정원이 찼습니다. 자리가 나면 다시 참가하거나 다른 코드를 입력하세요.",
  solo_room: "혼자 수사 전용 방입니다. 친구 방의 초대 코드를 확인하세요.",
  server_busy: "접속자가 많습니다. 잠시 후 다시 시도해 주세요.",
  removed_by_host: "방장이 좌석을 정리했습니다. 새 초대 코드를 확인하세요.",
  invalid_room: "방 코드가 올바르지 않습니다. 영문·숫자·붙임표 1~32자로 입력하세요.",
  invalid_nick: "이름을 확인해 주세요. 한글·영문·숫자 등 16자까지 사용할 수 있어요.",
  duplicate_nick: "이미 사용 중인 이름입니다. 다른 이름으로 참가하세요. 로그인 중이라면 기존 탭을 확인하세요.",
  in_progress: "경기가 이미 시작됐습니다. 다음 대기실에서 다시 참가하세요.",
  expired: "이 방은 만료되어 복구할 수 없습니다. 닫고 홈으로 돌아가거나 새 코드를 입력하세요.",
  already_exists: "이미 사용 중인 코드입니다. 새 방 코드를 만들거나 홈에서 코드로 참가하세요.",
};
type InvestigationTool = "matrix" | "timeline" | "evidence" | "oath" | "contract";

const PHASE_META = {
  lobby: ["용의자 대기실", "모두가 정체를 숨기면 자정의 사건이 시작됩니다."],
  reveal: ["역할 확인", "당신의 정체는 오직 당신만 볼 수 있습니다."],
  night: ["밤", "고개를 숙이고 자신의 행동을 선택하세요."],
  dawn: ["새벽", "밤사이 도시에 무슨 일이 있었을까요?"],
  day: ["낮 · 자유 토론", "모두 대화하되 현재 집중 발언자의 주장을 놓치지 마세요."],
  vote: ["피고 지목 투표", "변론을 들을 용의자 한 사람을 지목하세요."],
  defense: ["최후 변론", "지목된 용의자의 마지막 진술을 들으세요."],
  verdict: ["최종 판결", "변론을 들었다면 처형 또는 석방을 결정하세요."],
  result: ["투표 결과", "도시의 선택은 공개되지만 정체는 아직 비밀입니다."],
  gameover: ["게임 종료", "승패가 결정되었습니다."],
} as const;

const PHASE_ALERT_META: Record<GameState["phase"], { kicker: string; title: string; copy: string; icon: typeof Moon }> = {
  lobby: { kicker: "CASE LOBBY", title: "용의자 대기실", copy: "친구를 초대하고 모두 준비해 주세요.", icon: Users },
  reveal: { kicker: "IDENTITY REVEALED", title: "배역이 공개되었습니다", copy: "이 정체는 오직 당신만 볼 수 있습니다.", icon: ShieldQuestion },
  night: { kicker: "NIGHT HAS FALLEN", title: "밤이 되었습니다", copy: "말을 멈추고 자신의 능력을 선택하세요.", icon: Moon },
  dawn: { kicker: "DAWN REPORT", title: "새벽이 밝았습니다", copy: "밤사이 벌어진 사건이 곧 공개됩니다.", icon: Eye },
  day: { kicker: "OPEN DISCUSSION", title: "자유 토론이 시작됩니다", copy: "모두 발언할 수 있습니다. 집중 발언자의 주장과 반박을 비교하세요.", icon: MessageCircle },
  vote: { kicker: "FINAL BALLOT", title: "시민 투표가 시작됩니다", copy: "변론을 들을 피고 한 명을 지목하세요. 처형은 최종 판결에서 결정합니다.", icon: Vote },
  defense: { kicker: "FINAL DEFENSE", title: "최후 변론이 시작됩니다", copy: "피고에게만 마지막 발언권이 주어집니다.", icon: MessageCircle },
  verdict: { kicker: "CITY VERDICT", title: "최종 판결을 내려주세요", copy: "처형 또는 석방. 이제 도시가 결정합니다.", icon: Gavel },
  result: { kicker: "VERDICT", title: "판결을 집행합니다", copy: "처형 결과만 공개됩니다. 정체는 사건 종료까지 비밀입니다.", icon: Skull },
  gameover: { kicker: "CASE CLOSED", title: "사건이 종료되었습니다", copy: "승리 팀과 모든 배역을 확인하세요.", icon: Sparkles },
};

const PHASE_NARRATION: Record<GameState["phase"], string> = {
  lobby: "용의자 대기실입니다.",
  reveal: "배역이 공개되었습니다. 자신의 정체를 확인하세요.",
  night: "밤이 되었습니다. 모두 눈을 감으세요.",
  dawn: "새벽 사건 보고입니다.",
  day: "자유 토론을 시작합니다. 모든 생존자에게 발언권이 열립니다.",
  vote: "시민 투표를 시작합니다.",
  defense: "최후 변론을 시작합니다.",
  verdict: "처형 또는 석방을 결정하세요.",
  result: "도시의 판결을 공개합니다.",
  gameover: "사건이 종료되었습니다.",
};

function phaseNarration(game: GameState, phase: GameState["phase"]) {
  const latest = game.story.at(-1);
  const accused = game.players.find((player) => player.id === game.accused_id);
  if (phase === "gameover") return getEndingLine(game);
  if (phase === "reveal") {
    const role = ROLE_META[game.me.role];
    return `사건이 시작되었습니다. 당신은 ${role.name}입니다. ${role.goal}. ${role.power}.`;
  }
  if ((phase === "dawn" || phase === "result") && latest) {
    return phase === "dawn" ? `새벽 사건 보고입니다. ${latest}` : `판결 결과입니다. ${latest}`;
  }
  if (phase === "defense" && accused) return `${accused.n}님의 최후 변론을 시작합니다.`;
  if (phase === "day" && game.me.can_theorize) {
    return "낮 토론이 시작되었습니다. 공개 단서와 당신의 시간 조각을 연결해 증거 고리를 봉인하세요.";
  }
  return getNarrativeLine({ ...game, phase }) || PHASE_NARRATION[phase];
}

const PHASE_TRACK: GameState["phase"][] = ["reveal", "night", "dawn", "day", "vote", "defense", "verdict", "result"];
const PHASE_THREAT: Record<GameState["phase"], number> = { lobby: 8, reveal: 24, night: 72, dawn: 58, day: 42, vote: 82, defense: 88, verdict: 96, result: 94, gameover: 100 };
const REACTION_EMOJIS = ["👀", "⚠️", "👍", "🤥", "❓", "🩸"];
const VOICE_PREF_KEY = "black-midnight:voice-v2";
type AudioWindow = Window & typeof globalThis & { webkitAudioContext?: typeof AudioContext };

const TUTORIAL_SCENES = [
  { tag: "SCENE 01 · 정체", title: "밤에는 역할이 움직입니다", copy: "마피아는 습격하고 의사는 치료해요. 탐정은 한 명이 마피아인지 조사하고 시민은 아침을 기다려요. 9인부터 경호원이 합류해요.", icon: Moon },
  { tag: "SCENE 02 · 감식", title: "단서는 범인을 포함합니다", copy: "새벽마다 공개되는 현장 단서는 실제 습격자와 무고한 용의자를 함께 가리킵니다. 후보들의 알리바이를 직접 비교하세요.", icon: Search },
  { tag: "SCENE 03 · 토론", title: "낮에는 말이 증거입니다", copy: "단서와 달리 플레이어의 주장은 거짓일 수 있어요. 생존자에게 질문하고 내 수첩에 신뢰·보류·의심을 표시하세요.", icon: MessageCircle },
  { tag: "SCENE 04 · 재판", title: "지목은 곧 처형이 아닙니다", copy: "가장 많은 표를 받은 피고에게 최후 변론이 주어집니다. 진술을 들은 생존자들이 처형 또는 석방을 최종 결정합니다.", icon: Gavel },
  { tag: "SCENE 05 · 복기", title: "판결의 근거를 다시 보세요", copy: "게임이 끝나면 사건 복기에서 단서와 주요 진술, 표결을 확인하세요. 같은 멤버로 다시 시작할 수도 있어요.", icon: BookOpen },
];

function makeRoom(mode: JoinMode = "party") {
  const left = ["silent", "black", "hidden", "last", "red"];
  const right = ["moon", "alley", "hotel", "signal", "midnight"];
  const prefix = mode === "first" ? "first-" : mode === "solo" ? "solo-" : "";
  return `${prefix}${left[Math.floor(Math.random() * left.length)]}-${right[Math.floor(Math.random() * right.length)]}-${Math.floor(100 + Math.random() * 900)}`;
}

function getPlayerKey(room: string) {
  const storageKey = `black-midnight:${room}`;
  let key = localStorage.getItem(storageKey);
  if (!key) {
    key = crypto.randomUUID().replaceAll("-", "");
    localStorage.setItem(storageKey, key);
  }
  return key;
}

function secondsLeft(deadline: number, now: number) {
  return deadline ? Math.max(0, Math.ceil((deadline - now) / 1000)) : 0;
}

export default function GamePage() {
  const identity = useMe();
  const socketRef = useRef<GameSocket | null>(null);
  const receivedPhaseRef = useRef<string | null>(null);
  const chatAudienceRef = useRef<string | null>(null);
  const [readPublic, setReadPublic] = useState(false);
  const [inviteError, setInviteError] = useState(false);
  const soloLaunchRef = useRef(false);
  const chatScrollRef = useRef<HTMLDivElement>(null);
  const chatAtBottomRef = useRef(true);
  const chatComposingRef = useRef(false);
  const [hasNewChat, setHasNewChat] = useState(false);
  const [joined, setJoined] = useState(false);
  const [route, setRoute] = useState<Route>("party");
  const [nick, setNick] = useState("");
  const [codes, setCodes] = useState<Record<Route, string>>({party: "", solo: "", first: "", join: ""});
  const [entryReady, setEntryReady] = useState(false);
  const [entryError, setEntryError] = useState("");
  const [joinExisting, setJoinExisting] = useState(false);
  const [joinMode, setJoinMode] = useState<JoinMode>("party");
  const submitting = useRef(false);
  const updateCode = (value: string) => {
    setEntryError("");
    setCodes(prev => ({ ...prev, [route]: value }));
  };
  const [room, setRoom] = useState("");
  const [status, setStatus] = useState<ConnStatus>("connecting");
  const [welcome, setWelcome] = useState<WelcomeMsg | null>(null);
  const [game, setGame] = useState<GameState | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [chatText, setChatText] = useState("");
  const [questionText, setQuestionText] = useState("");
  const [tipText, setTipText] = useState("");
  const [willText, setWillText] = useState("");
  const [memoryText, setMemoryText] = useState("");
  const [sceneOrder, setSceneOrder] = useState<string[]>([]);
  const [theoryTarget, setTheoryTarget] = useState<string | null>(null);
  const [theoryClueId, setTheoryClueId] = useState<string | null>(null);
  const [theoryFragmentId, setTheoryFragmentId] = useState<string | null>(null);
  const [theoryStake, setTheoryStake] = useState<1 | 2>(1);
  const [oathTarget, setOathTarget] = useState<string | null>(null);
  const [oathText, setOathText] = useState("");
  const [contractTarget, setContractTarget] = useState<string | null>(null);
  const [contractText, setContractText] = useState("");
  const [ghostText, setGhostText] = useState("");
  const [notice, setNotice] = useState("");
  const modalReturnFocus = useRef(new WeakMap<HTMLElement, HTMLElement | null>());
  const [commandFailure, setCommandFailure] = useState<CommandFailure>({ serial: 0, message: "" });
  const [now, setNow] = useState(() => Date.now());
  const serverClockRef = useRef<{ server: number; monotonic: number } | null>(null);
  const [copied, setCopied] = useState(false);

  const [installPrompt, setInstallPrompt] = useState<InstallPromptEvent | null>(null);
  const [, setStats] = useState<LocalStats>({ games: 0, wins: 0, streak: 0 });
  const [tutorialOpen, setTutorialOpen] = useState(false);
  const [tutorialStep, setTutorialStep] = useState(0);
  const [joinOpen, setJoinOpen] = useState(false);
  const [inviteOpen, setInviteOpen] = useState(false);
  const [caseOpen, setCaseOpen] = useState(false);
  const [rankingOpen, setRankingOpen] = useState(false);
  const [leaderboard, setLeaderboard] = useState<LeaderboardEntry[] | null>();
  const [passportOpen, setPassportOpen] = useState(false);
  const [passport, setPassport] = useState<Passport | null>();
  const [networkStatus, setNetworkStatus] = useState<GameStatus | null>();
  const [voiceOn, setVoiceOn] = useState(true);
  const [voiceChatOn, setVoiceChatOn] = useState(false);
  const [voiceScope, setVoiceScope] = useState<string | null>(null);
  const [voiceConnection, setVoiceConnection] = useState<VoiceConnection>({ state: "idle", connectedPeers: 0, expectedPeers: 0, receivingPeers: 0, playbackBlocked: false, relayConfigured: false });
  const [micMuted, setMicMuted] = useState(false);
  const [soundOn, setSoundOn] = useState(true);
  const [termsAccepted, setTermsAccepted] = useState(false);
  const [settingsOpen, setSettingsOpen] = useState(false);
  const [legalPage, setLegalPage] = useState<LegalPage | null>(null);
  const [reportTarget, setReportTarget] = useState<{ id: string; name: string } | null>(null);
  const [reportReason, setReportReason] = useState("괴롭힘 또는 혐오 발언");
  const [blockedPlayers, setBlockedPlayers] = useState<string[]>([]);
  const blockedPlayersRef = useRef<string[]>([]);
  const [evidence, setEvidence] = useState<Record<string, -1 | 0 | 1>>({});
  const [mobileTab, setMobileTab] = useState<"case" | "suspects" | "talk" | "role">("suspects");
  const [investigationTool, setInvestigationTool] = useState<InvestigationTool>("timeline");
  const [seenChatId, setSeenChatId] = useState<string | null>(null);
  const [phaseAlert, setPhaseAlert] = useState<GameState["phase"] | null>(null);
  const [decisionFlash, setDecisionFlash] = useState<{ label: string; target: string } | null>(null);
  const pendingDecisionRef = useRef<{ kind: "action" | "vote" | "judge"; phase: string; target: string; execute?: boolean } | null>(null);
  const previousPhase = useRef<string | null>(null);
  const phaseAlertTimer = useRef<number | null>(null);
  const decisionFlashTimer = useRef<number | null>(null);
  const audioContextRef = useRef<AudioContext | null>(null);
  const voiceRoomRef = useRef<VoiceRoom | null>(null);
  const voiceIntentRef = useRef(false);
  const voiceConfigurationRef = useRef<VoiceConfiguration | null>(null);
  const voiceJoinPendingRef = useRef(false);
  const voiceAccessRef = useRef<{ scope: string | null; ids: string[] }>({ scope: null, ids: [] });
  const lastCountdownBeep = useRef<number | null>(null);
  const speechGenerationRef = useRef(0);
  const soundPhase = game?.phase;
  const countdownRemaining = game ? secondsLeft(game.deadline, now) : 0;
  const narrationText = game && soundPhase ? phaseNarration(game, soundPhase) : "";
  const roundEventId = game?.round_event?.id ?? null;
  const launchPhase = game?.phase;
  const launchPhaseId = game?.phase_id;
  const launchHost = game?.host;
  const launchPlayerId = game?.me.id;
  const roundEventTitle = game?.round_event?.title ?? "";
  const roundEventCopy = game?.round_event?.copy ?? "";
  const eventSpeechKey = game?.phase === "lobby" ? null : roundEventId;
  const latestTipId = game?.phase === "day"
    ? game.tips.filter((tip) => tip.round === game.round).at(-1)?.id ?? null
    : null;
  const voiceCanSpeak = Boolean(game && voiceScope && (
    voiceScope.endsWith(":ghost") || voiceScope.endsWith(":mafia")
    || ["lobby", "gameover"].includes(game.phase)
    || game.me.alive && (["day", "vote"].includes(game.phase)
      || (game.phase === "defense" && game.me.id === game.accused_id))
  ));
  const voiceChannelName = voiceScope?.endsWith(":ghost") ? "유령 전용 음성" : voiceScope?.endsWith(":mafia") ? "마피아 비밀 음성" : "실시간 음성 테이블";
  const voicePeerKey = game?.players.filter((player) => player.voice && !player.bot && player.id !== game.me.id && !blockedPlayers.includes(player.id)).map((player) => player.id).sort().join("|") ?? "";
  const myVoicePresent = game?.players.find((player) => player.id === game.me.id)?.voice ?? false;
  const ghostChannel = Boolean(game && !["lobby", "gameover"].includes(game.phase) && (!game.me.alive || game.me.role === "spectator"));
  const readingPublic = ghostChannel && readPublic;
  const channelChat = (ghostChannel && !readingPublic ? game?.ghost_chat : game?.chat) ?? [];
  const seenChatIndex = channelChat.findIndex((message) => message.id === seenChatId);
  const channelUnreadCount = seenChatIndex >= 0 ? channelChat.length - seenChatIndex - 1 : channelChat.length;
  const unreadChatCount = mobileTab === "talk" ? 0 : channelUnreadCount;

  useEffect(() => {
    const params = new URLSearchParams(location.search);
    let mounted = true;
    queueMicrotask(() => {
      if (!mounted) return;
      let draft: Partial<Record<Route | "name", string>> = {};
      try {
        const parsed = JSON.parse(sessionStorage.getItem(DRAFT_KEY) || "{}");
        if (parsed && Object.values(parsed).every(v => typeof v === "string")) draft = parsed;
      } catch { sessionStorage.removeItem(DRAFT_KEY); }
      const invited = params.has("room");
      const requested = normalizeRoom(params.get("room") || "");
      const name = draft.name ?? localStorage.getItem("black-midnight:nick") ?? "";
      setNick(name);
      setCodes({
        first: draft.first ?? makeRoom("first"), solo: draft.solo ?? makeRoom("solo"),
        party: draft.party ?? makeRoom(), join: invited ? requested : draft.join ?? "",
      });
      setEntryReady(true);
      if (invited) {
        if (!history.state?.entry) history.replaceState({ entry: "join" }, "");
        setRoute("join");
        if (requested && name && sessionStorage.getItem(SEAT_KEY) === requested &&
            localStorage.getItem("black-midnight:terms-v1") === "1") {
          setRoom(requested);
          setJoinExisting(true);
          setJoinMode(requested.startsWith("first-") ? "first" : requested.startsWith("solo-") ? "solo" : "party");
          setJoined(true);
        } else {
          setJoinOpen(true);
        }
      } else if (params.get("view") === "passport") setPassportOpen(true);
      else if (params.get("view") === "ranking") setRankingOpen(true);
      const savedStats = localStorage.getItem("black-midnight:stats");
      if (savedStats) {
        try { setStats(JSON.parse(savedStats) as LocalStats); } catch { localStorage.removeItem("black-midnight:stats"); }
      }
      // Audio is part of the core case experience by default. v2 deliberately
      // ignores the old opt-out key so returning players get the new default;
      // a new explicit mute choice is still persisted below.
      setVoiceOn(localStorage.getItem(VOICE_PREF_KEY) !== "0");
      setSoundOn(localStorage.getItem("black-midnight:sound") !== "0");
      setTermsAccepted(localStorage.getItem("black-midnight:terms-v1") === "1");
      try {
        const storedBlocks = JSON.parse(localStorage.getItem("black-midnight:blocked") || "[]") as string[];
        blockedPlayersRef.current = storedBlocks;
        setBlockedPlayers(storedBlocks);
      } catch { localStorage.removeItem("black-midnight:blocked"); }
    });
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw-v6.js").catch(() => undefined);
    const onInstall = (event: Event) => {
      event.preventDefault();
      setInstallPrompt(event as InstallPromptEvent);
    };
    window.addEventListener("beforeinstallprompt", onInstall);
    return () => {
      mounted = false;
      window.removeEventListener("beforeinstallprompt", onInstall);
    };
  }, []);


  useEffect(() => {
    if (entryReady) sessionStorage.setItem(DRAFT_KEY, JSON.stringify({...codes, name: nick}));
  }, [entryReady, codes, nick]);

  const statusPending = useRef(false);
  const refreshStatus = useCallback(async () => {
    if (statusPending.current) return;
    statusPending.current = true;
    try {
      const next = await fetchGameStatus();
      setNetworkStatus(next?.status === "online" && Number.isFinite(next.players) ? next : null);
    } catch { setNetworkStatus(null); }
    finally { statusPending.current = false; }
  }, []);

  useEffect(() => {
    if (joined) return;
    queueMicrotask(() => void refreshStatus());
    const refreshWhenVisible = () => { if (!document.hidden) void refreshStatus(); };
    const timer = window.setInterval(refreshWhenVisible, 30_000);
    document.addEventListener("visibilitychange", refreshWhenVisible);
    window.addEventListener("online", refreshWhenVisible);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refreshWhenVisible);
      window.removeEventListener("online", refreshWhenVisible);
    };
  }, [joined, refreshStatus]);

  useEffect(() => {
    if (!rankingOpen) return;
    let active = true;
    fetchLeaderboard().then(entries => { if (active) setLeaderboard(entries); }).catch(() => { if (active) setLeaderboard(null); });
    return () => { active = false; };
  }, [rankingOpen]);

  useEffect(() => {
    if (!identity?.coders_id || !passportOpen) {
      return;
    }
    let active = true;
    fetchPassport().then((data) => { if (active) setPassport(data); }).catch(() => { if (active) setPassport(null); });
    return () => { active = false; };
  }, [identity?.coders_id, passportOpen]);

  useEffect(() => {
    if (game?.phase !== "gameover") return;
    const timer = window.setTimeout(() => {
      fetchLeaderboard().then(setLeaderboard).catch(() => undefined);
      if (identity?.coders_id) fetchPassport().then(setPassport).catch(() => undefined);
    }, 900);
    return () => window.clearTimeout(timer);
  }, [game?.phase, identity?.coders_id]);

  useEffect(() => {
    if (!joined) return;
    const timer = window.setInterval(() => {
      const clock = serverClockRef.current;
      setNow(clock ? clock.server + performance.now() - clock.monotonic : Date.now());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [joined]);

  useEffect(() => {
    const modalOpen = joinOpen || tutorialOpen || inviteOpen || caseOpen || rankingOpen || passportOpen || settingsOpen || Boolean(legalPage) || Boolean(reportTarget);
    if (!modalOpen) return;
    const previousOverflow = document.body.style.overflow;
    const previousFocus = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const returnFocusByDialog = modalReturnFocus.current;
    document.body.style.overflow = "hidden";
    const topDialog = () => [...document.querySelectorAll<HTMLElement>('[role="dialog"][aria-modal="true"]')].at(-1);
    const openedDialog = topDialog();
    const background = openedDialog?.parentElement ? [...openedDialog.parentElement.children]
      .filter((node): node is HTMLElement => node instanceof HTMLElement && node !== openedDialog && !node.inert) : [];
    const coveredDialogs = background.filter(node => node.matches('[role="dialog"]'));
    background.forEach(node => { node.inert = true; });
    coveredDialogs.forEach(node => { node.setAttribute("aria-hidden", "true"); });
    // Keep each layer's original trigger across nested modal effects.
    if (openedDialog && !returnFocusByDialog.has(openedDialog)) returnFocusByDialog.set(openedDialog, previousFocus);
    const tabbable = (dialog: HTMLElement) => [...dialog.querySelectorAll<HTMLElement>('button:not([disabled]), a[href], input:not([disabled]), textarea:not([disabled]), select:not([disabled]), summary, [tabindex]:not([tabindex="-1"])')]
      .filter((element) => element.tabIndex >= 0 && element.getClientRects().length > 0);
    const initialFocus = window.requestAnimationFrame(() => {
      const dialog = topDialog();
      if (!dialog || dialog.contains(document.activeElement)) return;
      (dialog.querySelector<HTMLElement>("#landing-nick") ?? tabbable(dialog)[0])?.focus();
    });
    const closeTopModal = (event: KeyboardEvent) => {
      if (event.key === "Tab") {
        const dialog = topDialog();
        if (!dialog) return;
        const controls = tabbable(dialog);
        const first = controls[0], last = controls.at(-1);
        if (!first || !last) { event.preventDefault(); return; }
        if (!dialog.contains(document.activeElement) || (event.shiftKey ? document.activeElement === first : document.activeElement === last)) {
          event.preventDefault();
          (event.shiftKey ? last : first).focus();
        }
        return;
      }
      if (event.key !== "Escape" || event.isComposing) return;
      event.preventDefault();
      if (reportTarget) setReportTarget(null);
      else if (legalPage) {
        if (history.state?.legal) history.back();
        else setLegalPage(null);
      }
      else if (settingsOpen) setSettingsOpen(false);
      else if (rankingOpen) setRankingOpen(false);
      else if (passportOpen) setPassportOpen(false);
      else if (caseOpen) setCaseOpen(false);
      else if (inviteOpen) setInviteOpen(false);
      else if (tutorialOpen) {
        localStorage.setItem("black-midnight:tutorial-seen", "1");
        setTutorialOpen(false);
      }
      else if (joinOpen) {
        history.replaceState(null, "", location.pathname);
        setJoinOpen(false);
      }
    };
    window.addEventListener("keydown", closeTopModal);
    return () => {
      coveredDialogs.forEach(node => { node.removeAttribute("aria-hidden"); });
      background.forEach(node => { node.inert = false; });
      document.body.style.overflow = previousOverflow;
      window.cancelAnimationFrame(initialFocus);
      window.removeEventListener("keydown", closeTopModal);
      if (openedDialog && !openedDialog.isConnected) {
        const trigger = returnFocusByDialog.get(openedDialog);
        if (trigger?.isConnected) trigger.focus({ preventScroll: true });
        returnFocusByDialog.delete(openedDialog);
      }
    };
  }, [caseOpen, inviteOpen, joinOpen, legalPage, passportOpen, rankingOpen, reportTarget, settingsOpen, tutorialOpen]);

  const latestChatId = channelChat.at(-1)?.id;
  useEffect(() => {
    const scroll = chatScrollRef.current;
    if (!scroll) return;
    if (chatAtBottomRef.current) {
      scroll.scrollTop = scroll.scrollHeight;
    } else {
      setHasNewChat(true);
    }
  }, [latestChatId, mobileTab]);

  const showLatestChat = () => {
    const scroll = chatScrollRef.current;
    if (scroll) scroll.scrollTop = scroll.scrollHeight;
    chatAtBottomRef.current = true;
    setHasNewChat(false);
    setSeenChatId(channelChat.at(-1)?.id ?? null);
  };

  useEffect(() => {
    if (!game) return;
    const changed = previousPhase.current ? previousPhase.current !== game.phase : game.phase !== "lobby";
    if (changed) {
      lastCountdownBeep.current = null;
      setPhaseAlert(game.phase);
      setSelected(game.phase === "night" ? game.me.action_target : game.phase === "vote" ? game.me.vote_target : null);
      setMobileTab(
        game.phase === "reveal" ? "role"
          : game.phase === "defense" ? "talk"
            : ["dawn", "result"].includes(game.phase) ? "case"
              : "suspects",
      );
      setInvestigationTool(
        ["day", "vote"].includes(game.phase) ? "matrix"
          : game.phase === "gameover" ? "evidence"
            : "timeline",
      );
      if (phaseAlertTimer.current) window.clearTimeout(phaseAlertTimer.current);
      // A non-blocking phase cue stays visible long enough to read; the live HUD remains authoritative.
      phaseAlertTimer.current = window.setTimeout(() => setPhaseAlert(null), 4200);
    }
    if (previousPhase.current && previousPhase.current !== game.phase && "vibrate" in navigator && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) {
      navigator.vibrate(game.phase === "vote" || game.phase === "night" ? [70, 35, 70] : 45);
    }
    if (game.phase === "gameover" && previousPhase.current !== "gameover" && localStorage.getItem("black-midnight:last-finish") !== game.phase_id) {
      localStorage.setItem("black-midnight:last-finish", game.phase_id);
      const won = (game.winner === "mafia" && game.me.role === "mafia")
        || (game.winner === "citizen" && !["mafia", "trickster", "spectator"].includes(game.me.role))
        || (game.winner === "trickster" && game.me.role === "trickster");
      setStats((current) => {
        const next = { games: current.games + 1, wins: current.wins + (won ? 1 : 0), streak: won ? current.streak + 1 : 0 };
        localStorage.setItem("black-midnight:stats", JSON.stringify(next));
        return next;
      });
    }
    previousPhase.current = game.phase;
  }, [game]);


  useEffect(() => () => {
    voiceIntentRef.current = false;
    if (phaseAlertTimer.current) window.clearTimeout(phaseAlertTimer.current);
    if (decisionFlashTimer.current) window.clearTimeout(decisionFlashTimer.current);
    if (audioContextRef.current) void audioContextRef.current.close();
    voiceRoomRef.current?.stop();
    voiceRoomRef.current = null;
    if ("speechSynthesis" in window) window.speechSynthesis.cancel();
  }, []);

  useEffect(() => {
    if (!soundOn || !soundPhase || soundPhase === "lobby") return;
    const AudioContextClass = window.AudioContext || (window as AudioWindow).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = audioContextRef.current ?? new AudioContextClass();
    audioContextRef.current = context;
    void context.resume().catch(() => undefined);
    const start = context.currentTime + 0.02;
    const cueMap: Record<GameState["phase"], number[]> = {
      lobby: [180], reveal: [220, 330], night: [130, 98], dawn: [260, 390],
      day: [330, 440], vote: [170, 170, 220], defense: [150, 210], verdict: [110, 165, 110], result: [120, 90], gameover: [196, 294, 392],
    };
    const nodes: OscillatorNode[] = [];
    cueMap[soundPhase].forEach((frequency, index) => {
      const oscillator = context.createOscillator();
      const gain = context.createGain();
      oscillator.type = soundPhase === "night" || soundPhase === "result" ? "sawtooth" : "sine";
      oscillator.frequency.setValueAtTime(frequency, start + index * 0.16);
      gain.gain.setValueAtTime(0.0001, start + index * 0.16);
      gain.gain.exponentialRampToValueAtTime(0.035, start + index * 0.16 + 0.04);
      gain.gain.exponentialRampToValueAtTime(0.0001, start + index * 0.16 + 0.55);
      oscillator.connect(gain).connect(context.destination);
      oscillator.start(start + index * 0.16);
      oscillator.stop(start + index * 0.16 + 0.58);
      nodes.push(oscillator);
    });
    return () => nodes.forEach((node) => { try { node.stop(); } catch { /* cue already ended */ } });
  }, [soundPhase, soundOn]);

  useEffect(() => {
    if (!soundOn || countdownRemaining <= 0 || countdownRemaining > 5 || countdownRemaining === lastCountdownBeep.current) return;
    const AudioContextClass = window.AudioContext || (window as AudioWindow).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = audioContextRef.current ?? new AudioContextClass();
    audioContextRef.current = context;
    lastCountdownBeep.current = countdownRemaining;
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.type = countdownRemaining === 1 ? "square" : "sine";
    oscillator.frequency.value = 470 + (5 - countdownRemaining) * 85;
    gain.gain.setValueAtTime(0.0001, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.035, context.currentTime + .015);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + .13);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + .14);
  }, [countdownRemaining, soundOn]);

  const speakLine = useCallback((text: string, interrupt = true) => {
    if (!voiceOn || !text.trim() || !("speechSynthesis" in window)) return;
    const synth = window.speechSynthesis;
    const generation = speechGenerationRef.current + 1;
    speechGenerationRef.current = generation;
    if (interrupt) synth.cancel();
    let spoken = false;
    const play = () => {
      if (spoken || generation !== speechGenerationRef.current) return;
      spoken = true;
      const line = new SpeechSynthesisUtterance(text.trim());
      const koreanVoices = synth.getVoices().filter((voice) => voice.lang.toLowerCase().startsWith("ko"));
      line.voice = koreanVoices.find((voice) => /(injoon|hyunsu|male|남성|natural|neural)/i.test(voice.name))
        ?? koreanVoices.find((voice) => /(google|microsoft|apple)/i.test(voice.name))
        ?? koreanVoices[0]
        ?? null;
      line.lang = "ko-KR";
      line.rate = 0.88;
      line.pitch = 0.78;
      line.volume = 0.96;
      synth.speak(line);
    };
    if (synth.getVoices().length > 0) {
      try { synth.resume(); } catch { /* some browsers expose a no-op resume */ }
      play();
      return;
    }
    const onVoicesChanged = () => {
      synth.removeEventListener("voiceschanged", onVoicesChanged);
      try { synth.resume(); } catch { /* some browsers expose a no-op resume */ }
      play();
    };
    synth.addEventListener("voiceschanged", onVoicesChanged);
    window.setTimeout(() => {
      synth.removeEventListener("voiceschanged", onVoicesChanged);
      play();
    }, 300);
  }, [voiceOn]);

  useEffect(() => {
    if (!voiceOn || !soundPhase || !narrationText || !("speechSynthesis" in window)) return;
    // A phase announcement is the director's hand-off. Cancel an older line
    // before speaking the new one so browser-specific speech queues cannot
    // overlap or make the current phase sound like it was cut in half.
    speakLine(narrationText, true);
    return () => {
      speechGenerationRef.current += 1;
    };
  }, [narrationText, soundPhase, speakLine, voiceOn]);

  useEffect(() => {
    if (!voiceOn || !eventSpeechKey || !roundEventTitle || !roundEventCopy) return;
    const timer = window.setTimeout(() => {
      speakLine(`자정 사건 카드. ${roundEventTitle}. ${roundEventCopy}`, false);
    }, 3600);
    return () => window.clearTimeout(timer);
  }, [eventSpeechKey, roundEventCopy, roundEventTitle, speakLine, voiceOn]);

  useEffect(() => {
    if (!voiceOn || !latestTipId) return;
    const timer = window.setTimeout(() => {
      speakLine("익명 제보가 도착했습니다. 작성자는 공개되지 않습니다. 사건 기록에서 내용을 확인하세요.", false);
    }, 260);
    return () => window.clearTimeout(timer);
  }, [latestTipId, speakLine, voiceOn]);

  useEffect(() => {
    if (!joined || !room || !nick) return;
    receivedPhaseRef.current = null;
    const key = getPlayerKey(room);
    const socket = new GameSocket(gameSocketUrl(room, nick, key, joinExisting), {
      onStatus: (nextStatus) => {
        if (nextStatus !== "open") {
          voiceAccessRef.current = { scope: null, ids: [] };
          voiceRoomRef.current?.configureScope(null, []);
          setVoiceScope(null);
        }
        setStatus(nextStatus);
      },
      onFatal: (reason) => {
        voiceIntentRef.current = false;
        voiceRoomRef.current?.stop();
        voiceRoomRef.current = null;
        setVoiceChatOn(false);
        setWelcome(null);
        setGame(null);
        setJoined(false);
        setJoinOpen(true);
        history.replaceState({ entry: "join" }, "");
        submitting.current = false;
        if (sessionStorage.getItem(SEAT_KEY) === room) {
          sessionStorage.removeItem(SEAT_KEY);
          setRoute("join");
          setCodes(prev => ({...prev, join: room}));
        }
        setEntryError(admissionErrors[reason]);
      },
      onMessage: (raw) => {
        const msg = raw as WelcomeMsg | GameState | VoiceConfiguration | { t: "error" | "notice"; message: string } | { t: "voice_signal"; from: string; data: VoiceSignal; scope: string };
        if (msg.t === "welcome") {
          if (voiceRoomRef.current?.rebindIdentity(msg.id)) {
            voiceAccessRef.current = { scope: null, ids: [] };
            setVoiceScope(null);
          }
          sessionStorage.setItem(SEAT_KEY, room);
          setWelcome(msg as WelcomeMsg);
          // Only an authenticated resumed welcome can re-announce voice intent.
          if (voiceIntentRef.current) {
            socketRef.current?.send({ t: "voice_config" });
            socketRef.current?.send({ t: "voice_presence", enabled: true });
          }
        } else if (msg.t === "state") {
          const next = msg as GameState;
          const pending = pendingDecisionRef.current;
          if (pending && pending.phase !== next.phase_id) pendingDecisionRef.current = null;
          else if (pending) {
            const accepted = pending.kind === "action" ? next.me.action_target === pending.target
              : pending.kind === "vote" ? next.me.vote_target === pending.target
                : next.me.judgement === pending.execute;
            if (accepted) {
              const index = next.players.findIndex((p) => p.id === pending.target);
              const targetName = pending.target === "skip" ? "기권" : index >= 0 ? `${index + 1}번 · ${next.players[index].n}` : "피고";
              setDecisionFlash({ label: "서버 접수 완료 · 마감 전 변경 가능", target: targetName });
              pendingDecisionRef.current = null;
              if (decisionFlashTimer.current) window.clearTimeout(decisionFlashTimer.current);
              decisionFlashTimer.current = window.setTimeout(() => setDecisionFlash(null), 2600);
            }
          }
          if (typeof next.server_now === "number") {
            serverClockRef.current = { server: next.server_now, monotonic: performance.now() };
            setNow(next.server_now);
          }
          const access = {
            scope: next.voice_scope ?? null,
            ids: next.players.filter((player) => player.voice && !player.bot && player.id !== next.me.id && !blockedPlayersRef.current.includes(player.id)).map((player) => player.id),
          };
          voiceAccessRef.current = access;
          voiceRoomRef.current?.configureScope(access.scope, access.ids);
          setVoiceScope(access.scope);
          const phaseChanged = receivedPhaseRef.current !== next.phase_id;
          receivedPhaseRef.current = next.phase_id;
          const audience = !["lobby", "gameover"].includes(next.phase) && !next.me.alive
            ? "ghost" : next.phase === "night" && next.me.role === "mafia" ? "mafia" : "public";
          // A private draft must never migrate to another audience.
          if (chatAudienceRef.current !== audience || (phaseChanged && next.phase === "lobby")) {
            setChatText("");
            setReadPublic(false);
            setSeenChatId(null);
            chatAtBottomRef.current = true;
            setHasNewChat(false);
            chatAudienceRef.current = audience;
          }
          if (phaseChanged) {
            setDecisionFlash(null);
            setQuestionText("");
            setTipText("");
            setWillText("");
            if (next.phase !== "lobby") setInviteOpen(false);
            if (next.phase === "lobby" || next.phase === "reveal") {
              setMemoryText("");
              setEvidence({});
              setCaseOpen(false);
              setInviteError(false);
            }
          }
          setGame({
            ...next,
            players: next.players.map((player) => ({ ...player, score: player.score ?? 0, voice: player.voice ?? false })),
            round_event: next.round_event ?? null,
            tips: next.tips ?? [],
            pressure_counts: next.pressure_counts ?? {},
            pressure_progress: next.pressure_progress ?? { completed: 0, total: 0, sealed: false },
             awards: next.awards ?? [],
             case_mode: next.case_mode ?? (next.lobby_mode === "first" ? "first" : "classic"),
             case_grade: next.case_grade ?? "",
             case_badges: next.case_badges ?? [],
             final_highlights: next.final_highlights ?? [],
             best_persuader: next.best_persuader ?? null,
             ai_social: next.ai_social ?? [],
             contracts: next.contracts ?? [],
            accused_id: next.accused_id ?? null,
            judgement_counts: next.judgement_counts ?? { execute: 0, spare: 0 },
            ballot_feed: next.ballot_feed ?? [],
            clues: next.clues ?? [],
            night_summary: next.night_summary ?? null,
            cross_examinations: next.cross_examinations ?? [],
            night_replay: next.night_replay ?? [],
            public_leads: next.public_leads ?? [],
            memory_reveals: next.memory_reveals ?? [],
            scene_progress: next.scene_progress ?? { completed: 0, total: 0 },
            theory_board: next.theory_board ?? [],
            oaths: next.oaths ?? [],
            ghost_echoes: next.ghost_echoes ?? [],
            director_beats: next.director_beats ?? [],
            decision_progress: next.decision_progress ?? { completed: 0, total: 0 },
            case_log: next.case_log ?? next.story ?? [],
            reactions: next.reactions ?? [],
            speaker_id: next.speaker_id ?? null,
            speaker_deadline: next.speaker_deadline ?? 0,
            interrogation_order: next.interrogation_order ?? [],
            questions: next.questions ?? [],
            claims: next.claims ?? [],
            read_summary: next.read_summary ?? {},
            moments: next.moments ?? [],
            me: {
              ...next.me,
              reads: next.me.reads ?? {},
              can_tip: next.me.can_tip ?? false,
              can_challenge: next.me.can_challenge ?? false,
              can_leave_will: next.me.can_leave_will ?? false,
              private_lead: next.me.private_lead ?? null,
              ghost_prediction: next.me.ghost_prediction ?? null,
              ghost_correct: next.me.ghost_correct ?? null,
              pressure_target: next.me.pressure_target ?? null,
              mission_completed: next.me.mission_completed ?? false,
              memory_prompt: next.me.memory_prompt ?? "사건 직전 마지막으로 본 사람과 장소를 기록하세요.",
              memory_seal: next.me.memory_seal ?? null,
              can_seal_memory: next.me.can_seal_memory ?? false,
              scene_fragments: next.me.scene_fragments ?? [],
              scene_result: next.me.scene_result ?? null,
              can_reconstruct: next.me.can_reconstruct ?? false,
              theory: next.me.theory ?? null,
              theory_stakes: next.me.theory_stakes ?? 0,
              can_theorize: next.me.can_theorize ?? false,
              oath_target: next.me.oath_target ?? null,
              oath_text: next.me.oath_text ?? "",
              can_oath: next.me.can_oath ?? false,
              can_ghost_message: next.me.can_ghost_message ?? false,
              ghost_message: next.me.ghost_message ?? null,
            },
          });
          if (phaseChanged) {
            setSceneOrder([]);
            setTheoryTarget(null);
            setTheoryClueId(null);
            setTheoryFragmentId(null);
            setTheoryStake(1);
            setOathTarget(next.me.oath_target ?? null);
            setOathText("");
            setContractTarget(null);
            setContractText("");
            setGhostText("");
          }
          setSelected((current) => {
            if (phaseChanged) {
              if (next.phase === "night") return next.me.action_target ?? null;
              if (next.phase === "vote") return next.me.vote_target ?? null;
              return null;
            }
            return current && next.players.some((p) => p.id === current && p.alive) ? current : null;
          });
        } else if (msg.t === "error" || msg.t === "notice") {
          if (msg.t === "error") {
            pendingDecisionRef.current = null;
            setDecisionFlash(null);
            setCommandFailure((previous) => ({ serial: previous.serial + 1, message: msg.message }));
          }
          setNotice(msg.message);
          window.setTimeout(() => setNotice(""), 3200);
        } else if (msg.t === "voice_signal") {
          void voiceRoomRef.current?.handleSignal(msg.from, msg.data, msg.scope);
        } else if (msg.t === "voice_config") {
          voiceConfigurationRef.current = msg;
          voiceRoomRef.current?.configureIce(msg);
        }
      },
    });
    socketRef.current = socket;
    return () => socket.close();
  }, [joined, room, nick, joinExisting]);

  // A solo room is a deliberate one-tap path: once the socket confirms the
  // lobby, the host immediately asks the server to seat the AI cast and start
  // the case. Party rooms keep the ready/invite flow unchanged.
  useEffect(() => {
    if (!joined || !["solo", "first"].includes(joinMode) || launchPhase !== "lobby" || launchHost !== launchPlayerId) return;
    if (soloLaunchRef.current) return;
    soloLaunchRef.current = true;
    const firstTimer = window.setTimeout(() => {
      socketRef.current?.send({ t: joinMode === "first" ? "first_start" : "solo_start", phase_id: launchPhaseId });
    }, 220);
    return () => {
      window.clearTimeout(firstTimer);
      soloLaunchRef.current = false;
    };
  }, [joined, joinMode, launchHost, launchPhase, launchPhaseId, launchPlayerId]);

  // The landing page is intentionally long. When a player opens the join
  // sheet from its lower CTA, browsers preserve the old scroll offset while
  // replacing the landing tree with the game tree. Always start the case at
  // the top so the room header and phase director are immediately visible.
  useEffect(() => {
    if (!joined) return;
    const reset = () => {
      window.scrollTo(0, 0);
      const shell = document.querySelector<HTMLElement>(".game-shell");
      if (shell) shell.scrollTop = 0;
    };
    const frame = window.requestAnimationFrame(reset);
    return () => window.cancelAnimationFrame(frame);
  }, [joined, room]);


  useEffect(() => {
    if (!voiceChatOn || status !== "open") return;
    if (!myVoicePresent) {
      voiceRoomRef.current?.configureScope(voiceScope, []);
      if (voiceScope) socketRef.current?.send({ t: "voice_presence", enabled: true });
      return;
    }
    void voiceRoomRef.current?.syncPeers(voiceScope, voicePeerKey ? voicePeerKey.split("|") : []);
  }, [myVoicePresent, status, voiceChatOn, voicePeerKey, voiceScope]);

  useEffect(() => {
    if (!voiceChatOn) return;
    voiceRoomRef.current?.setMicEnabled(status === "open" && myVoicePresent && voiceCanSpeak && !micMuted);
  }, [micMuted, myVoicePresent, status, voiceCanSpeak, voiceChatOn, voiceScope]);

  const submitJoin = (event: FormEvent) => {
    event.preventDefault();
    const { name: safeNick, room: safeRoom, invalidName, invalidRoom } =
      validateEntry(route, identity?.display_name || nick, codes[route], Boolean(identity?.display_name));
    if (invalidName || invalidRoom || !termsAccepted || submitting.current) return;
    submitting.current = true;
    setEntryError("");
    setJoinExisting(route === "join");
    setJoinMode(route === "join" ? "party" : route);
    setNotice("");
    localStorage.setItem("black-midnight:terms-v1", "1");
    localStorage.setItem("black-midnight:nick", safeNick);
    const query = new URLSearchParams({ room: safeRoom });
    if (route === "solo" || route === "first") query.set("mode", route);
    history.replaceState(null, "", `?${query.toString()}`);
    soloLaunchRef.current = false;
    setNick(safeNick);
    setRoom(safeRoom);
    setStatus("connecting");
    setJoinOpen(false);
    setJoined(true);
  };

  const cancelJoin = (home = false) => {
    submitting.current = false;
    sessionStorage.removeItem(SEAT_KEY);
    history.replaceState(null, "", location.pathname);
    voiceIntentRef.current = false;
    voiceConfigurationRef.current = null;
    voiceRoomRef.current?.stop();
    voiceRoomRef.current = null;
    setVoiceChatOn(false);
    socketRef.current?.close(true);
    socketRef.current = null;
    soloLaunchRef.current = false;
    setJoined(false);
    setJoinOpen(!home);
    setWelcome(null);
    setGame(null);
    setStatus("connecting");
    setNotice("");
    setEntryError(home ? "" : "연결을 중단했습니다. 입력을 확인한 뒤 다시 시도하세요.");
  };

  const send = (message: object) => {
    const command = message as { t?: string };
    const transportOnly = command.t?.startsWith("voice_") || command.t === "report";
    // Bind to the snapshot that rendered this action, never a later socket event.
    const payload = transportOnly ? message : { ...message, phase_id: game?.phase_id };
    const sent = (transportOnly || status === "open") && (socketRef.current?.send(payload) ?? false);
    if (!sent) {
      setNotice("연결을 복구하는 중입니다. 입력은 전송되지 않았으니 연결 후 다시 시도해 주세요.");
      window.setTimeout(() => setNotice(""), 3200);
    }
    return sent;
  };
  const blockPlayer = (id: string, name: string) => {
    const next = blockedPlayers.includes(id) ? blockedPlayers.filter((item) => item !== id) : [...blockedPlayers, id];
    blockedPlayersRef.current = next;
    setBlockedPlayers(next);
    localStorage.setItem("black-midnight:blocked", JSON.stringify(next));
    setNotice(next.includes(id) ? `${name}님을 차단했습니다. 대화와 음성이 숨겨집니다.` : `${name}님의 차단을 해제했습니다.`);
    window.setTimeout(() => setNotice(""), 3200);
  };
  const submitReport = (event: FormEvent) => {
    event.preventDefault();
    if (!reportTarget) return;
    if (send({ t: "report", target: reportTarget.id, reason: reportReason })) setReportTarget(null);
  };
  const me = game?.players.find((player) => player.id === game.me.id);
  const role = game?.me.role || "citizen";
  const roleMeta = ROLE_META[role];
  const RoleIcon = roleMeta.icon;
  const phase = game ? PHASE_META[game.phase] : PHASE_META.lobby;
  const remaining = countdownRemaining;
  const alertMeta = phaseAlert ? PHASE_ALERT_META[phaseAlert] : null;
  const PhaseAlertIcon = alertMeta?.icon ?? Moon;
  const phaseProgressIndex = game?.phase === "gameover" ? PHASE_TRACK.length : game ? PHASE_TRACK.indexOf(game.phase) : -1;
  const caseNarrative: CaseNarrative | null = game ? getCaseNarrative(game.case_profile.id) : null;
  const activeChapter = game ? getActiveChapter(game) : null;
  const narrativeLine = game ? getNarrativeLine(game) : "";
  const selectedPlayer = game?.players.find((player) => player.id === selected) ?? null;
  const selectedPlayerIndex = selectedPlayer && game ? game.players.findIndex((player) => player.id === selectedPlayer.id) : 0;
  const urgencyBoost = remaining > 0 && remaining <= 10 ? (10 - remaining) * 2 : 0;
  const cityThreat = game ? Math.min(100, PHASE_THREAT[game.phase] + urgencyBoost) : 0;
  const aliveCount = game?.players.filter((player) => player.alive).length ?? 0;
  const lostCount = game ? game.players.length - aliveCount : 0;
  const accusedPlayer = game?.players.find((player) => player.id === game.accused_id) ?? null;
  const accusedIndex = accusedPlayer && game ? game.players.findIndex((player) => player.id === accusedPlayer.id) : 0;
  const isAccused = Boolean(game && game.me.id === game.accused_id);
  const unreadyPlayers = game?.players.filter((player) => player.connected && !player.bot && player.id !== game.host && !player.ready) ?? [];
  const readyHumans = game?.players.filter((player) => player.connected && !player.bot && (player.id === game.host || player.ready)).length ?? 0;
  const humanCount = game?.players.filter((player) => player.connected && !player.bot).length ?? 0;
  const readySeats = game?.players.filter((player) => player.bot || player.connected).length ?? 0;
  const decision = decisionFlash?.label.includes("확인 중") ? decisionFlash.label : game && decisionSummary(game);
  const inviteAllowed = game?.phase === "lobby" && game.lobby_mode === "party";
  const currentSpeaker = game?.players.find((player) => player.id === game.speaker_id) ?? null;
  const currentSpeakerIndex = currentSpeaker && game ? game.players.findIndex((player) => player.id === currentSpeaker.id) : 0;
  const isCurrentSpeaker = Boolean(game && game.me.id === game.speaker_id);
  const speakerRemaining = game ? secondsLeft(game.speaker_deadline, now) : 0;
  const canChat = (ghostChannel && !readingPublic) || Boolean(game && ["lobby", "gameover"].includes(game.phase)
    || game?.phase === "vote" && game.me.alive && role !== "spectator"
    || game?.phase === "day" && game.me.alive
    || game?.phase === "defense" && isAccused && game.me.alive
    || game?.phase === "night" && role === "mafia" && game.me.alive);
  const canReact = Boolean(game && (game.phase === "gameover" || (game.me.alive && ["day", "vote"].includes(game.phase))));
  const playerLabel = (id: string | undefined, name: string) => {
    const index = id ? game?.players.findIndex((player) => player.id === id) ?? -1 : -1;
    return index >= 0 ? `${String(index + 1).padStart(2, "0")} · ${name}` : name;
  };
  const voiceCount = game?.players.filter((player) => player.voice).length ?? 0;
  const voicePermissionLabel = !voiceCanSpeak ? "단계에 따라 자동 음소거" : micMuted ? "마이크 꺼짐" : "마이크 켜짐";
  const voiceConnectionLabel = status !== "open" ? "서버 재연결 중 · 마이크 일시 중지"
    : !myVoicePresent ? "음성 참여 상태 확인 중"
      : voiceConnection.expectedPeers === 0 ? `${voiceCount}명 참여 · 대화 상대 대기`
        : voiceConnection.state === "failed" ? "일부 음성 연결 실패 · 다시 연결해 주세요"
          : voiceConnection.state === "recovering" ? "음성 연결 자동 복구 중"
            : `${voiceConnection.connectedPeers}/${voiceConnection.expectedPeers}명 음성 연결 · ${voiceConnection.receivingPeers > 0 ? "음성 수신 중" : voicePermissionLabel}`;

  const targetPlayers = useMemo(() => {
    if (!game || !game.me.alive || role === "spectator") return [];
    return game.players.filter((player) => {
      if (!player.alive) return false;
      if (game.phase === "vote") return player.id !== game.me.id;
      if (game.phase !== "night") return false;
      if (role === "mafia") return !player.mafia;
      if (role === "detective" || role === "bodyguard") return player.id !== game.me.id;
      return role === "doctor";
    });
  }, [game, role]);

  const targetPlayerIds = useMemo(() => new Set(targetPlayers.map((player) => player.id)), [targetPlayers]);
  const visibleChat = channelChat.filter((message) => !message.from_id || !blockedPlayers.includes(message.from_id));
  const suspicionByPlayer = useMemo(() => {
    const result = new Map<string, number>();
    if (!game) return result;
    for (const player of game.players) {
      const readHeat = (game.read_summary[player.id]?.suspect ?? 0) * 12;
      const pressureHeat = (game.pressure_counts[player.id] ?? 0) * 16;
      result.set(player.id, readHeat + pressureHeat + player.votes * 14);
    }
    for (const clue of game.clues) {
      for (const suspectId of clue.suspect_ids) result.set(suspectId, (result.get(suspectId) ?? 0) + 24);
    }
    for (const lead of game.public_leads) result.set(lead.suspect_id, (result.get(lead.suspect_id) ?? 0) + 18);
    for (const [playerId, score] of result) result.set(playerId, Math.min(100, score));
    return result;
  }, [game]);

  const actionCopy = role === "mafia" ? "습격할 사람" : role === "doctor" ? "치료할 사람" : "조사할 사람";
  const refinedActionCopy = role === "bodyguard" ? "경호할 사람" : actionCopy;
  const lobbyDirective = !game ? "" : !inviteAllowed ? "역할을 배정하고 있습니다."
    : game.host !== game.me.id && !me?.ready ? "준비하기를 눌러 방장에게 알려 주세요."
    : readySeats < game.min_players ? `시작하려면 ${game.min_players - readySeats}명이 더 필요합니다. 친구를 초대하거나 AI로 채우세요.`
    : unreadyPlayers.length ? `${unreadyPlayers.length}명이 아직 준비 중입니다.`
    : game.host === game.me.id ? "준비가 끝났습니다. 게임을 시작하세요." : "방장이 시작할 때까지 기다려 주세요.";
  const currentDirective = !game || game.phase === "lobby" ? lobbyDirective
    : game.phase !== "gameover" && (!game.me.alive || role === "spectator") ? "관전 중입니다. 생존자의 진술과 사건 기록을 비교하세요."
    : game.phase === "reveal" ? roleMeta.goal
    : game.phase === "night" ? (["mafia", "doctor", "detective", "bodyguard"].includes(role) ? roleMeta.power : "침묵을 유지하고 아침의 사건 보고를 기다리세요.")
    : game.phase === "day" ? (game.me.can_challenge && game.claims.some((claim) => claim.round === game.round && claim.speaker_id !== game.me.id) ? "진술과 밤의 기록을 나란히 읽고, 근거를 제시해 질문하세요." : game.speaker_id === game.me.id ? "당신의 집중 발언입니다. 확인한 사실과 판단을 공식 진술로 남기세요." : "자유롭게 대화하고 집중 발언자의 근거를 들어보세요. 기록이 모이면 질문할 수 있습니다.")
    : game.phase === "vote" ? "변론을 들을 한 명을 지목하세요. 최다 득표 동률이나 지목 0표면 처형 없이 넘어갑니다."
    : game.phase === "defense" ? (isAccused ? "당신의 마지막 변론입니다. 행동과 주장을 명확히 설명하세요." : "피고의 마지막 진술에서 모순을 찾으세요.")
    : game.phase === "verdict" ? (isAccused ? "피고는 판결에서 제외됩니다." : `${accusedPlayer?.n ?? "피고"}의 처형과 석방 중 고르세요. 동률이면 석방합니다.`)
    : game.phase === "gameover" ? victoryReason(game)
    : "사건 보고를 확인하고 다음 단계에 대비하세요.";

  const nextPhaseLabel = !game || game.phase === "lobby" ? PHASE_META.reveal[0]
    : game.phase === "gameover" ? "재대결 또는 새 사건"
      : game.phase === "result" ? "다음 밤 또는 사건 종료"
        : (() => {
            const index = PHASE_TRACK.indexOf(game.phase);
            const next = index >= 0 ? PHASE_TRACK[index + 1] : undefined;
            return next ? PHASE_META[next][0] : "다음 수사 단계";
          })();
  const objectiveView: "case" | "suspects" | "talk" | "role" = !game ? "suspects"
    : game.phase === "reveal" ? "role"
      : game.phase === "day" ? "suspects"
        : game.phase === "defense" ? "talk"
        : ["result", "gameover"].includes(game.phase) ? "case"
          : "suspects";
  const objectiveActionLabel = !game ? "수사 열기"
    : game.phase === "reveal" ? "내 역할 보기"
      : game.phase === "night" ? "대상 선택"
        : game.phase === "dawn" ? "타임라인 열기"
          : game.phase === "day" ? "증언 대조하기"
            : game.phase === "vote" ? "용의자 선택"
              : game.phase === "defense" ? "변론 열기"
                : game.phase === "verdict" ? "판결 열기"
                  : "사건 기록 보기";
  const focusCurrentObjective = useCallback(() => {
    if (!game) return;
    setMobileTab(objectiveView);
    if (game.phase === "dawn") setInvestigationTool("timeline");
    window.requestAnimationFrame(() => {
      const selector = game.phase === "dawn" ? ".investigation-deck"
        : ["night", "vote"].includes(game.phase) ? ".player-grid"
          : game.phase === "day" ? ".cross-exam-panel"
          : game.phase === "verdict" ? ".action-bar"
          : objectiveView === "talk" ? ".chat-card"
            : objectiveView === "role" ? ".role-panel"
              : objectiveView === "case" ? ".story-card"
                : ".table-panel";
      document.querySelector(selector)?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "nearest" });
    });
  }, [game, objectiveView]);

  const focusTargets = () => {
    setMobileTab("suspects");
    window.requestAnimationFrame(() => document.querySelector(".player-grid")?.scrollIntoView({ behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth", block: "start" }));
  };

  const installApp = async () => {
    if (!installPrompt) return;
    await installPrompt.prompt();
    await installPrompt.userChoice;
    setInstallPrompt(null);
  };

  const closeTutorial = () => {
    localStorage.setItem("black-midnight:tutorial-seen", "1");
    setTutorialOpen(false);
  };

  const inviteLink = () => `${location.origin}/?room=${encodeURIComponent(room)}`;
  const copyInvite = async () => {
    try {
      await navigator.clipboard.writeText(inviteLink());
      setInviteError(false);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
      setInviteError(true);
      setInviteOpen(true);
    }
  };

  const shareInvite = async () => {
    if (!navigator.share) return copyInvite();
    try {
      await navigator.share({ title: "검은 자정 초대", text: `검은 자정 방 '${room}'에 초대합니다.`, url: inviteLink() });
    } catch (error) {
      if (!(error instanceof Error && error.name === "AbortError")) setInviteError(true);
    }
  };

  const createPoster = async (kind: "invite" | "result") => {
    const image = new Image();
    image.src = "/midnight-city-ui.webp";
    await new Promise<void>((resolve, reject) => {
      image.onload = () => resolve();
      image.onerror = () => reject(new Error("이미지를 불러오지 못했습니다."));
    });
    const canvas = document.createElement("canvas");
    canvas.width = 1080;
    canvas.height = 1350;
    const ctx = canvas.getContext("2d");
    if (!ctx) return;
    const scale = Math.max(canvas.width / image.width, canvas.height / image.height);
    ctx.drawImage(image, (canvas.width - image.width * scale) / 2, (canvas.height - image.height * scale) / 2, image.width * scale, image.height * scale);
    const gradient = ctx.createLinearGradient(0, 0, 0, canvas.height);
    gradient.addColorStop(0, "rgba(5,7,10,.15)");
    gradient.addColorStop(.42, "rgba(5,7,10,.58)");
    gradient.addColorStop(1, "rgba(5,7,10,.97)");
    ctx.fillStyle = gradient;
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "#d22b3f";
    ctx.fillRect(80, 86, 84, 8);
    ctx.fillStyle = "#eeeae2";
    ctx.font = "700 72px serif";
    ctx.fillText("검은 자정", 80, 185);
    ctx.fillStyle = "#a1a5ad";
    ctx.font = "500 25px sans-serif";
    ctx.fillText("BLACK MIDNIGHT · SOCIAL DEDUCTION", 84, 232);
    if (kind === "invite") {
      ctx.fillStyle = "#d22b3f";
      ctx.font = "700 28px sans-serif";
      ctx.fillText("PRIVATE INVITATION", 84, 840);
      ctx.fillStyle = "#eeeae2";
      ctx.font = "700 56px sans-serif";
      ctx.fillText("당신을 자정의 테이블로 초대합니다", 84, 920);
      ctx.fillStyle = "#a1a5ad";
      ctx.font = "400 30px sans-serif";
      ctx.fillText("설치 없이 링크를 열고, 이름만 정하면 시작됩니다.", 84, 978);
      ctx.fillStyle = "#eeeae2";
      ctx.font = "700 86px monospace";
      ctx.fillText(room, 84, 1102);
      ctx.fillStyle = "#777d87";
      ctx.font = "500 23px sans-serif";
      ctx.fillText("ROOM CODE", 88, 1142);
    } else if (game) {
      const winner = game.winner === "mafia" ? "마피아 팀 승리" : game.winner === "trickster" ? "광대 단독 승리" : "시민 팀 승리";
      ctx.fillStyle = "#d22b3f";
      ctx.font = "700 28px sans-serif";
      ctx.fillText("CASE CLOSED", 84, 845);
      ctx.fillStyle = "#eeeae2";
      ctx.font = "700 72px sans-serif";
      ctx.fillText(winner, 84, 940);
      ctx.fillStyle = "#b9bdc4";
      ctx.font = "500 34px sans-serif";
      ctx.fillText(`나의 역할 · ${roleMeta.name}`, 84, 1010);
      ctx.fillText(`사건 기록 · ${game.round}일째 밤`, 84, 1062);
    }
    ctx.fillStyle = "#737984";
    ctx.font = "400 24px monospace";
    ctx.fillText("black-midnight.coders.kr", 84, 1240);
    const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, "image/png"));
    if (!blob) return;
    const file = new File([blob], kind === "invite" ? "black-midnight-invite.png" : "black-midnight-case-file.png", { type: "image/png" });
    const shareData = { title: "검은 자정", text: kind === "invite" ? `방 코드 ${room}에서 기다리고 있습니다.` : "검은 자정 사건 기록", files: [file] };
    if (navigator.share && navigator.canShare?.(shareData)) {
      await navigator.share(shareData).catch(() => undefined);
      return;
    }
    const href = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = href;
    link.download = file.name;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1000);
  };

  const toggleVoice = () => {
    const next = !voiceOn;
    setVoiceOn(next);
    localStorage.setItem(VOICE_PREF_KEY, next ? "1" : "0");
    if (!next) {
      speechGenerationRef.current += 1;
      if ("speechSynthesis" in window) window.speechSynthesis.cancel();
    }
  };

  const toggleVoiceChat = async () => {
    if (voiceJoinPendingRef.current) return;
    if (voiceChatOn) {
      voiceIntentRef.current = false;
      send({ t: "voice_presence", enabled: false });
      voiceRoomRef.current?.stop();
      voiceRoomRef.current = null;
      setVoiceChatOn(false);
      setMicMuted(false);
      return;
    }
    if (!welcome || status !== "open") return;
    voiceJoinPendingRef.current = true;
    const room = new VoiceRoom(
      welcome.id,
      (target, data, scope) => send({ t: "voice_signal", target, data, scope }),
      (message) => {
        setNotice(message);
        window.setTimeout(() => setNotice(""), 3600);
      },
      (summary) => { if (voiceRoomRef.current === room) setVoiceConnection(summary); },
      () => { socketRef.current?.send({ t: "voice_config" }); },
      () => {
        if (voiceRoomRef.current !== room) return;
        voiceRoomRef.current = null;
        voiceIntentRef.current = false;
        socketRef.current?.send({ t: "voice_presence", enabled: false });
        setVoiceChatOn(false);
        setMicMuted(false);
        setNotice("마이크 연결이 끊겼습니다. 장치를 확인하고 다시 참여하거나 텍스트로 계속하세요.");
        window.setTimeout(() => setNotice(""), 4200);
      },
    );
    voiceRoomRef.current = room;
    if (voiceConfigurationRef.current) room.configureIce(voiceConfigurationRef.current);
    try {
      await room.start();
      if (voiceRoomRef.current !== room) { room.stop(); return; }
      const access = voiceAccessRef.current;
      room.configureScope(access.scope, access.ids);
      setVoiceChatOn(true);
      voiceIntentRef.current = true;
      setMicMuted(false);
      send({ t: "voice_presence", enabled: true });
    } catch (error) {
      room.stop();
      if (voiceRoomRef.current === room) voiceRoomRef.current = null;
      setNotice(error instanceof Error && error.name === "NotAllowedError"
        ? "마이크 접근이 차단됐습니다. 브라우저에서 허용하거나 텍스트로 계속하세요."
        : "마이크를 사용할 수 없습니다. 장치를 확인하거나 텍스트로 계속하세요.");
      window.setTimeout(() => setNotice(""), 4200);
    } finally {
      voiceJoinPendingRef.current = false;
    }
  };

  const toggleSound = () => {
    const next = !soundOn;
    setSoundOn(next);
    localStorage.setItem("black-midnight:sound", next ? "1" : "0");
    if (!next) return;
    const AudioContextClass = window.AudioContext || (window as AudioWindow).webkitAudioContext;
    if (!AudioContextClass) return;
    const context = audioContextRef.current ?? new AudioContextClass();
    audioContextRef.current = context;
    void context.resume().catch(() => undefined);
    const oscillator = context.createOscillator();
    const gain = context.createGain();
    oscillator.frequency.value = 330;
    gain.gain.setValueAtTime(0.025, context.currentTime);
    gain.gain.exponentialRampToValueAtTime(0.0001, context.currentTime + 0.18);
    oscillator.connect(gain).connect(context.destination);
    oscillator.start();
    oscillator.stop(context.currentTime + 0.2);
  };

  const commitDecision = (kind: "action" | "vote") => {
    if (!selectedPlayer) return;
    if (!send({ t: kind, target: selectedPlayer.id })) return;
    pendingDecisionRef.current = { kind, phase: game!.phase_id, target: selectedPlayer.id };
    setDecisionFlash({ label: "서버 접수 확인 중", target: playerLabel(selectedPlayer.id, selectedPlayer.n) });
    if (decisionFlashTimer.current) window.clearTimeout(decisionFlashTimer.current);
    decisionFlashTimer.current = window.setTimeout(() => setDecisionFlash(null), 2600);
    if ("vibrate" in navigator && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate(kind === "vote" ? [45, 30, 90] : 60);
  };

  const commitSkip = () => {
    if (!game || !send({ t: "vote", target: "skip" })) return;
    setSelected(null);
    pendingDecisionRef.current = { kind: "vote", phase: game.phase_id, target: "skip" };
    setDecisionFlash({ label: "기권 접수 확인 중", target: "이번 피고 지목 투표" });
  };

  const commitJudgement = (execute: boolean) => {
    if (!send({ t: "judge", execute })) return;
    pendingDecisionRef.current = { kind: "judge", phase: game!.phase_id, target: accusedPlayer?.id ?? "", execute };
    setDecisionFlash({ label: "판결 접수 확인 중", target: accusedPlayer ? playerLabel(accusedPlayer.id, accusedPlayer.n) : "피고" });
    if (decisionFlashTimer.current) window.clearTimeout(decisionFlashTimer.current);
    decisionFlashTimer.current = window.setTimeout(() => setDecisionFlash(null), 2600);
    if ("vibrate" in navigator && !window.matchMedia("(prefers-reduced-motion: reduce)").matches) navigator.vibrate(execute ? [45, 30, 90] : 55);
  };

  const submitChat = (event: FormEvent) => {
    event.preventDefault();
    if (chatComposingRef.current || !canChat) return;
    const text = chatText.trim();
    if (!text) return;
    if (!send({ t: ghostChannel ? "ghost_chat" : "chat", text })) return;
    setChatText("");
  };

  const submitQuestion = (event: FormEvent) => {
    event.preventDefault();
    const text = questionText.trim();
    if (!text || !currentSpeaker) return;
    if (!send({ t: "question", text })) return;
    setQuestionText("");
  };

  const submitTip = (event: FormEvent) => {
    event.preventDefault();
    const text = tipText.trim();
    if (!text || !game?.me.can_tip) return;
    if (!send({ t: "tip", text })) return;
    setTipText("");
  };

  const submitWill = (event: FormEvent) => {
    event.preventDefault();
    const text = willText.trim();
    if (!text) return;
    if (!send({ t: "will", text })) return;
    setWillText("");
  };

  const submitMemory = (event: FormEvent) => {
    event.preventDefault();
    const text = memoryText.trim();
    if (!text || !game?.me.can_seal_memory) return;
    if (!send({ t: "memory_seal", text })) return;
    setMemoryText("");
  };

  const submitOath = (event: FormEvent) => {
    event.preventDefault();
    if (!game?.me.can_oath || !oathTarget) return;
    if (!send({ t: "oath", target: oathTarget, text: oathText.trim() })) return;
    setOathText("");
  };

  const submitContract = (event: FormEvent) => {
    event.preventDefault();
    if (!contractTarget || contractText.trim().length < 5 || game?.contracts?.some((item) => item.owner_id === game.me.id && item.round === game.round)) return;
    if (!send({ t: "contract", target: contractTarget, text: contractText.trim() })) return;
    setContractText("");
  };

  const submitGhostEcho = (event: FormEvent) => {
    event.preventDefault();
    const text = ghostText.trim();
    if (!text || !game?.me.can_ghost_message) return;
    if (!send({ t: "ghost_echo", text })) return;
    setGhostText("");
  };

  const submitScene = () => {
    if (!game?.me.can_reconstruct || sceneOrder.length < 2) return;
    send({ t: "reconstruct", order: sceneOrder });
  };

  const submitTheory = (event: FormEvent) => {
    event.preventDefault();
    if (!game?.me.can_theorize || !theoryTarget || !theoryClueId || !theoryFragmentId) return;
    if (!send({ t: "theory", target: theoryTarget, clue_id: theoryClueId, fragment_id: theoryFragmentId, stake: theoryStake })) return;
    setTheoryTarget(null);
    setTheoryClueId(null);
    setTheoryFragmentId(null);
    setTheoryStake(1);
    speakLine("증거 연결 고리를 봉인했습니다. 진실은 사건 종료 후 검증됩니다.", false);
  };

  const copyCaseFile = async () => {
    if (!game) return;
    const roles = game.players.filter((player) => player.role).map((player) => `${player.n} — ${ROLE_META[player.role!].name} · ${player.score}점`).join("\n");
    const clues = game.clues.map((clue) => `${clue.code} ${clue.title} — ${clue.detail}`).join("\n");
    const theories = game.theory_board.map((theory) => {
      const verdict = theory.status ? ` · ${theory.status} ${theory.matched_links ?? 0}/${theory.total_links ?? 3}` : " · 검증 대기";
      return `DAY ${theory.round} · ${theory.owner} → ${theory.target} · ${theory.clue_code} ${theory.clue_title} + ${theory.fragment_time} ${theory.fragment_title} · 인장 ${theory.stake}${verdict}`;
    }).join("\n");
    const tips = game.tips.map((tip) => `DAY ${tip.round} · 익명 제보 — ${tip.text}`).join("\n");
    const history = game.case_log.map((line, index) => `${String(index + 1).padStart(2, "0")}  ${line}`).join("\n");
    try {
      await navigator.clipboard.writeText(`[검은 자정 · ${room}]\n${roles}\n\n현장 단서\n${clues || "아직 확보된 단서 없음"}\n\n증거 연결 고리\n${theories || "봉인된 가설 없음"}\n\n익명 제보\n${tips || "도착한 익명 제보 없음"}\n\n사건 기록\n${history}`);
      setNotice("전체 사건 기록을 복사했습니다.");
    } catch {
      setNotice("기록을 복사하지 못했습니다. 브라우저의 클립보드 권한을 확인해 주세요.");
    }
  };

  // The platform mounts its support link outside React. Keep its URL and behavior.
  useEffect(() => {
    const localizeSupport = () => {
      const link = document.querySelector<HTMLAnchorElement>('a[href^="https://coders.kr/support?site=black-midnight"]');
      if (!link) return;
      const label = link.querySelector("span");
      if (label?.textContent === "Donate") label.textContent = "후원하기";
      const container = link.parentElement;
      if (container?.parentElement === document.body) container.dataset.midnightSupport = "";
      link.setAttribute("aria-label", "후원하기");
    };
    localizeSupport();
    const observer = new MutationObserver(localizeSupport);
    observer.observe(document.body, { childList: true });
    return () => observer.disconnect();
  }, []);

  const openEntry = (next: Route) => {
    if (!entryReady || joinOpen) return;
    setNotice("");
    setEntryError("");
    setRoute(next);
    setJoinOpen(true);
    history.pushState({entry: next}, "", location.pathname);
  };

  useEffect(() => {
    const onBack = () => {
      if (joined) return;
      setLegalPage(history.state?.legal ?? null);
      setJoinOpen(Boolean(history.state?.entry));
      if (history.state?.entry) setRoute(history.state.entry);
    };
    window.addEventListener("popstate", onBack);
    return () => window.removeEventListener("popstate", onBack);
  }, [joined]);

  if (!joined) {
    return (
      <main className="landing-shell">
        <div className="grain" />
        {notice && <div className="toast" role="status">{notice}</div>}
        <MidnightLanding
          players={networkStatus?.players ?? null}
          statusFailed={networkStatus === null}
          onPlay={openEntry}
          onJoin={() => openEntry("join")}
          onGuide={() => { setTutorialStep(0); setTutorialOpen(true); }}
          onRanking={() => setRankingOpen(true)}
          onPassport={() => setPassportOpen(true)}
          onSettings={() => setSettingsOpen(true)}
        />

        {joinOpen && <EntryPanel route={route} code={codes[route]} nick={identity?.display_name || nick} member={Boolean(identity?.display_name)}
          status={networkStatus ? "온라인 · " + networkStatus.players + "명 접속" : networkStatus === null ? "인원 조회 실패" : "연결 확인 중"}
          retry={refreshStatus} error={entryError} accepted={termsAccepted}
          onName={value => { setEntryError(""); setNick(value); }}
          onCode={updateCode} onNew={() => { if (route !== "join") updateCode(makeRoom(route)); }}
          onLegal={page => {
            history.replaceState({ entry: route }, "");
            history.pushState({entry: route, legal: page}, "");
            setLegalPage(page);
          }}
          onConsent={setTermsAccepted} onSubmit={submitJoin} onClose={() => { history.replaceState(null, "", location.pathname); setJoinOpen(false); }}
          install={installPrompt && <button className="install-button" type="button" onClick={installApp}><Smartphone size={16} /> 홈 화면에 앱 설치</button>} />}
        {tutorialOpen && <TutorialModal onStart={() => { closeTutorial(); openEntry("first"); }} step={tutorialStep} setStep={setTutorialStep} onClose={closeTutorial} />}
        {rankingOpen && <RankingModal entries={leaderboard} signedIn={Boolean(identity)} onClose={() => setRankingOpen(false)} />}
        {passportOpen && <PassportModal passport={passport} signedIn={Boolean(identity)} onClose={() => setPassportOpen(false)} />}
        {settingsOpen && <SettingsModal voiceOn={voiceOn} soundOn={soundOn} onVoice={toggleVoice} onSound={toggleSound} onLegal={setLegalPage} onClose={() => setSettingsOpen(false)} />}
        {legalPage && <LegalModal page={legalPage} onClose={() => history.state?.legal ? history.back() : setLegalPage(null)} />}
      </main>
    );
  }

  if (!game || !welcome) {
    const loadingTitle = status === "reconnecting" ? "사건 서버에 다시 연결하는 중…" : "사건 서버에 연결하는 중…";
    const loadingCopy = status === "reconnecting"
      ? "연결하지 못해 자동으로 재시도하고 있습니다. 입력한 정보는 유지됩니다."
      : "서버가 입장을 확인하고 있습니다. 입력한 이름과 방 코드는 유지됩니다.";
    return (
      <main className="loading-screen">
        <div className="loading-card" role="status" aria-live="polite">
          <Moon className="moon-loader" />
          <span className="loading-kicker">ROOM · {room || "UNKNOWN"}</span>
          <h1>{loadingTitle}</h1>
          <p>{loadingCopy}</p>
          <div className="loading-progress" aria-hidden="true"><i /></div>
          {status === "reconnecting" && <button type="button" onClick={() => socketRef.current?.retry()}>지금 다시 연결</button>}
          <button type="button" onClick={() => cancelJoin()}><ChevronLeft size={15} /> 입장 화면으로 돌아가기</button>
        </div>
      </main>
    );
  }

  return (
    <main className={`game-shell phase-${game.phase} mobile-view-${mobileTab} ${remaining > 0 && remaining <= 10 && game.phase !== "reveal" ? "is-urgent" : ""}`}>
      <div className="grain" />
      <div className="city-atmosphere" aria-hidden="true"><i /><i /><i /></div>
      {notice && <div className="toast" role="status">{notice}</div>}
      {status !== "open" && <div className="reconnect-veil" role="status" aria-live="assertive"><div><Radio size={22} /><span><b>사건 기록 재연결 중</b><small>저장된 사건 기록을 불러옵니다. 복구 확인 뒤 선택을 다시 전송해 주세요.</small></span><button type="button" onClick={() => socketRef.current?.retry()}>지금 다시 연결</button><button type="button" onClick={() => cancelJoin(true)}>홈으로</button></div></div>}
      {decisionFlash && <div className="decision-flash" role="status"><LockKeyhole size={18} /><span><small>COMMAND SEALED</small><b>{decisionFlash.label}</b><em>{decisionFlash.target}</em></span></div>}
      {phaseAlert && alertMeta && (
        <div className={`phase-alert phase-alert-${phaseAlert}`} role="status" aria-live="polite" aria-atomic="true">
          <div className="phase-alert-card">
            <span className="phase-alert-kicker">{alertMeta.kicker}</span>
            <div className="phase-alert-icon"><PhaseAlertIcon size={30} /></div>
            <h2>{alertMeta.title}</h2>
            <p>{alertMeta.copy}</p>
            {remaining > 0 && <div className="phase-alert-countdown" aria-hidden="true"><b>{remaining}</b><span>초 남음</span></div>}
            <button className="phase-alert-continue" type="button" aria-label="단계 알림 닫기" onClick={() => setPhaseAlert(null)}><X size={16} /></button>
            <div className="phase-alert-line"><i /></div>
          </div>
        </div>
      )}

      <header className="topbar">
        <div className="mini-brand"><Moon size={18} fill="currentColor" /><span>검은 자정</span><button className="guide-button" onClick={() => { setTutorialStep(0); setTutorialOpen(true); }}><Film size={13} />플레이 가이드</button><button className="guide-button" onClick={() => setRankingOpen(true)}><Trophy size={13} />랭킹</button><button className="guide-button passport-guide-button" onClick={() => setPassportOpen(true)}><Award size={13} />패스포트</button><button className="guide-button" onClick={() => setSettingsOpen(true)}><Settings size={13} />설정</button></div>
        <div className="room-pill">
          {game.phase === "lobby"
            ? <><span>방 코드</span><b>{room}</b></>
            : <b className="phase-clock">{phase[0]}{game.deadline > 0 && ` · ${remaining}초`}</b>}
          {inviteAllowed && <>
            <button onClick={copyInvite} aria-label="초대 링크 복사">{copied ? <Check size={15} /> : <Clipboard size={15} />}</button>
            <button onClick={() => setInviteOpen(true)} aria-label="친구 초대 열기"><UserPlus size={15} /></button>
          </>}
          <button onClick={() => cancelJoin(true)} aria-label="방을 나가고 홈으로"><ChevronLeft size={16} />홈</button>
        </div>
        <div className={`connection ${status}`}><i />{status === "open" ? `${game.players.filter((p) => p.connected).length}명 접속` : "재연결 중"}</div>
      </header>

      <section className="phase-banner">
        <div className="scene-vignette" aria-hidden="true"><i /><span /></div>
        <div className="threat-monitor"><div><Siren size={14} /><span>CITY THREAT</span><b>{cityThreat}%</b></div><div className="threat-bar"><i style={{ width: `${cityThreat}%` }} /></div><small>{aliveCount} ALIVE · {lostCount} LOST</small></div>
        <div className="phase-kicker">{game.case_mode === "first" ? "FIRST CASE · GUIDED 4-SEAT · " : game.mode === "solo" ? "SOLO CASE · " : ""}{game.case_profile.code} · {game.case_profile.location} · {game.round ? `DAY ${game.round}` : "WAITING ROOM"}</div>
        <h1>{phase[0]}</h1>
        <p><b>{game.case_profile.title}</b><span>{phase[1]}</span></p>
        <div className="phase-now" aria-live="polite"><i /><b>{PHASE_ALERT_META[game.phase].title}</b><span>{remaining > 0 ? `${remaining}초 남음` : game.phase === "lobby" ? "시작 대기 중" : "진행 중"}</span></div>
        <div className="case-command-center" aria-live="polite">
          <div className="command-now"><span><i /><small>NOW</small></span><b>{phase[0]}</b><em>{remaining > 0 ? `${remaining}초` : game.phase === "lobby" ? "대기" : "진행"}</em></div>
          <div className="command-objective"><Crosshair size={15} /><span>{decision && <strong className="decision-receipt">{decision}</strong>}<b>{currentDirective}</b></span></div>
          <div className="command-next"><small>NEXT</small><b>{nextPhaseLabel}</b></div>
          <button type="button" onClick={focusCurrentObjective}>{objectiveActionLabel}<ChevronRight size={15} /></button>
        </div>
        <div className="phase-track" aria-label="게임 진행 단계">
          {PHASE_TRACK.map((stage, index) => <div key={stage} title={PHASE_META[stage][0]} aria-current={game.phase === stage ? "step" : undefined} className={`${game.phase === stage ? "active" : ""} ${phaseProgressIndex > index ? "done" : ""}`}><i /><span>{PHASE_META[stage][0]}</span></div>)}
        </div>
        {game.deadline > 0 && <div className={`timer ${remaining <= 10 ? "urgent" : ""}`} role="timer" aria-label={`현재 단계 ${remaining}초 남음`}><small>남은 시간</small><div><span>{String(Math.floor(remaining / 60)).padStart(2, "0")}</span>:<span>{String(remaining % 60).padStart(2, "0")}</span></div></div>}
      </section>

      {game.case_mode === "first" && <FirstCaseCoach game={game} role={{ name: roleMeta.name, goal: roleMeta.goal, power: roleMeta.power }} />}

      <div className="game-grid">
        <aside className={`role-panel role-${roleMeta.color}`}>
          {game.phase === "lobby" ? <><div className="panel-label">SEALED IDENTITY</div><div className="sealed-role"><ShieldQuestion size={36} /><span>CLASSIFIED</span></div><h2>배역 봉인</h2><p>게임이 시작되는 순간 당신만의 역할이 공개됩니다.</p><div className="sealed-notice"><Skull size={14} /><span>이 방의 누군가는 마피아가 됩니다.</span></div></> : <><div className="panel-label">MY SECRET</div><div className={`role-photo avatar-photo avatar-${Math.max(0, game.players.findIndex((player) => player.id === game.me.id)) % 12}`}><span><RoleIcon size={24} /></span></div><h2>{roleMeta.name}</h2><p>{roleMeta.copy}</p><div className="role-dossier"><div><Crosshair size={13} /><span><small>WIN CONDITION</small><b>{roleMeta.goal}</b></span></div><div><Activity size={13} /><span><small>FIELD ABILITY</small><b>{roleMeta.power}</b></span></div><p>{roleMeta.cover}</p></div>{role === "mafia" && <div className="secret-box"><b>마피아 동료</b><span>{game.players.filter((p) => p.mafia && p.id !== game.me.id).map((p) => p.n).join(", ") || "당신 혼자입니다"}</span></div>}{game.me.intel.length > 0 && <div className="secret-box intel"><b>나만의 조사 기록</b>{game.me.intel.map((line) => <span key={line}>{line}</span>)}</div>}{game.me.mission && <div className="secret-box mission"><b>이번 판 비밀 미션</b><span>{game.me.mission}</span><em className={game.me.mission_completed ? "completed" : ""}>{game.me.mission_completed ? "MISSION COMPLETE · +10" : "진행 중"}</em></div>}<div className="evidence-board"><div><Search size={14} /><b>나만의 추리 보드</b></div>{game.players.filter((player) => player.id !== game.me.id).map((player) => <div className="evidence-row" key={player.id}><span>{player.n}</span><button aria-pressed={evidence[player.id] === 1} className={evidence[player.id] === 1 ? "safe active" : "safe"} onClick={() => setEvidence((current) => ({ ...current, [player.id]: current[player.id] === 1 ? 0 : 1 }))}>안전</button><button aria-pressed={evidence[player.id] === -1} className={evidence[player.id] === -1 ? "suspect active" : "suspect"} onClick={() => setEvidence((current) => ({ ...current, [player.id]: current[player.id] === -1 ? 0 : -1 }))}>의심</button></div>)}</div>{!game.me.alive && role !== "spectator" && <div className="dead-stamp">사망</div>}</>}
          </aside>

        <section className="table-panel">
          <div className="panel-heading"><div><span>{game.phase === "lobby" ? "SUSPECT FILES" : "THE TABLE"}</span><h2>{game.phase === "lobby" ? "용의자 명단" : "참가자"}</h2></div><div>{game.phase === "lobby" ? `${game.players.length}/${game.max_players}명 참가` : `${aliveCount}명 생존`}</div></div>
          {game.phase === "gameover" && <MatchReview game={game} />}
          {["dawn", "day", "vote", "defense", "verdict", "gameover"].includes(game.phase) && <CrossExaminationPanel key={`${game.room}:${game.round}`} game={game} connection={status} failure={commandFailure} onCommand={send} />}
          {caseNarrative && activeChapter && <details className="scene-context"><summary><BookOpen size={15} /><span>{game.case_profile.title}</span><small>{activeChapter.label}</small></summary><NarrativeSceneCard game={game} narrative={caseNarrative} chapter={activeChapter} narrativeLine={narrativeLine} /></details>}
          {game.phase === "lobby" && game.lobby_mode === "first" && humanCount === 1 && game.host === game.me.id && <section className="solo-mode-card first-case-card"><div className="solo-mode-icon"><BookOpen size={22} /></div><div><small>FIRST CASE · GUIDED 4-SEAT</small><b>첫 사건 · 4가지 역할로 배우기</b><p>마피아·의사·탐정·시민만 등장합니다. 실제 경기를 하며 역할과 각 단계의 다음 행동을 진행관이 설명합니다.</p></div><button type="button" onClick={() => send({ t: "first_start" })}><Sparkles size={15} />첫 사건 시작</button></section>}
          {game.phase === "lobby" && game.lobby_mode === "solo" && humanCount === 1 && game.host === game.me.id && <section className="solo-mode-card"><div className="solo-mode-icon"><Bot size={22} /></div><div><small>SOLO CASE MODE · AI CAST</small><b>혼자서도 한 편의 사건을 시작하세요</b><p>이 방은 혼자 수사 전용입니다. 7명의 AI 용의자가 자동으로 합류한 뒤 사건이 시작됩니다.</p></div><button type="button" onClick={() => send({ t: "solo_start" })}><Sparkles size={15} />혼자 사건 시작</button></section>}
          {game.round_event && game.phase !== "lobby" && (
            <details className="round-event-brief"><summary><Sparkles size={15} /><span>{game.round_event.title}</span><small>이번 낮의 사건 규칙</small></summary><section className={`round-event-card event-${game.round_event.id}`}>
              <div><Sparkles size={17} /><span><small>{game.round_event.tag} · DAY {game.round}</small><b>{game.round_event.title}</b></span></div>
              <p>{game.round_event.copy}</p>
              <footer><span>{game.pressure_progress.sealed && game.phase === "day" ? "긴급 지목 봉인 중" : "긴급 지목 현황"}</span><b>{game.pressure_progress.completed}/{game.pressure_progress.total}</b></footer>
            </section></details>
          )}
          {game.me.private_lead && game.phase !== "lobby" && <PrivateLeadCard lead={game.me.private_lead} canReveal={game.phase === "day" && game.me.alive} onReveal={() => send({ t: "reveal_lead", lead_id: game.me.private_lead?.id })} />}
          {game.phase === "reveal" && <MemorySealCard game={game} text={memoryText} setText={setMemoryText} onSubmit={submitMemory} />}
          {["dawn", "day", "vote", "gameover"].includes(game.phase) && (
            <details className="case-tools" open={game.phase === "dawn" ? true : undefined}><summary><FileText size={15} /><span>수사 도구</span><small>타임라인 · 증거 고리 · 개인 판단</small></summary><section className="investigation-deck">
              <header className="investigation-deck-head">
                <span><small>CASE WORKBENCH · DAY {game.round}</small><b>수사 도구 작업대</b></span>
                <em>{game.me.scene_result ? "타임라인 봉인 완료" : game.phase === "gameover" ? "최종 가설 검토" : "필요한 도구만 펼쳐서 사용하세요"}</em>
              </header>
              <nav aria-label="수사 도구 선택">
                {["day", "vote", "gameover"].includes(game.phase) && <button type="button" className={investigationTool === "matrix" ? "active" : ""} aria-pressed={investigationTool === "matrix"} onClick={() => setInvestigationTool("matrix")}><Search size={14} /><span>용의자 맵</span></button>}
                {["dawn", "day", "vote"].includes(game.phase) && <button type="button" className={investigationTool === "timeline" ? "active" : ""} aria-pressed={investigationTool === "timeline"} onClick={() => setInvestigationTool("timeline")}><TimerReset size={14} /><span>타임라인</span>{game.me.scene_result && <Check size={12} />}</button>}
                {["day", "vote", "gameover"].includes(game.phase) && <button type="button" className={investigationTool === "evidence" ? "active" : ""} aria-pressed={investigationTool === "evidence"} onClick={() => setInvestigationTool("evidence")}><Link2 size={14} /><span>증거 고리</span>{game.me.theory && <Check size={12} />}</button>}
                {game.phase === "day" && <button type="button" className={investigationTool === "oath" ? "active" : ""} aria-pressed={investigationTool === "oath"} onClick={() => setInvestigationTool("oath")}><ShieldCheck size={14} /><span>공개 맹세</span></button>}
                {game.phase === "day" && <button type="button" className={investigationTool === "contract" ? "active" : ""} aria-pressed={investigationTool === "contract"} onClick={() => setInvestigationTool("contract")}><Users size={14} /><span>비밀 계약</span></button>}
              </nav>
              <div className="investigation-deck-body">
                {investigationTool === "matrix" && ["day", "vote", "gameover"].includes(game.phase) && <DeductionMatrix game={game} suspicion={suspicionByPlayer} marks={evidence} selected={selected} onSelect={setSelected} onMark={(playerId, mark) => setEvidence((current) => ({ ...current, [playerId]: current[playerId] === mark ? 0 : mark }))} onOpenEvidence={() => setInvestigationTool("evidence")} />}
                {investigationTool === "timeline" && ["dawn", "day", "vote"].includes(game.phase) && <SceneReconstructionCard game={game} order={sceneOrder} setOrder={setSceneOrder} onSubmit={submitScene} />}
                {investigationTool === "evidence" && ["day", "vote", "gameover"].includes(game.phase) && <EvidenceChainCard game={game} target={theoryTarget} setTarget={setTheoryTarget} clueId={theoryClueId} setClueId={setTheoryClueId} fragmentId={theoryFragmentId} setFragmentId={setTheoryFragmentId} stake={theoryStake} setStake={setTheoryStake} onSubmit={submitTheory} />}
                {investigationTool === "oath" && game.phase === "day" && <OathCard game={game} target={oathTarget} setTarget={setOathTarget} text={oathText} setText={setOathText} onSubmit={submitOath} />}
                {investigationTool === "contract" && game.phase === "day" && <ContractCard game={game} target={contractTarget} setTarget={setContractTarget} text={contractText} setText={setContractText} onSubmit={submitContract} onResponse={(contractId, accepted) => send({ t: "contract_response", contract_id: contractId, accepted })} />}
              </div>
            </section></details>
          )}
          {!game.me.alive && !["spectator", "mafia"].includes(role) && <AfterlifePanel game={game} onPredict={(target) => send({ t: "ghost_predict", target })} ghostText={ghostText} setGhostText={setGhostText} onEcho={submitGhostEcho} />}
          {accusedPlayer && ["defense", "verdict"].includes(game.phase) && (
            <div className={`trial-stage trial-${game.phase}`}>
              <div className="trial-light" />
              <div className={`trial-portrait avatar-photo avatar-${Math.max(0, accusedIndex) % 12}`}><span>ACCUSED</span></div>
              <div className="trial-copy">
                <small>{game.phase === "defense" ? "FINAL DEFENSE IN PROGRESS" : "CITY VERDICT IN PROGRESS"}</small>
                <h2>{playerLabel(accusedPlayer.id, accusedPlayer.n)}</h2>
                <p>{game.phase === "defense" ? (isAccused ? "마지막 발언권이 당신에게 주어졌습니다." : "피고의 진술이 끝날 때까지 판결을 보류하세요.") : "처형 표가 석방 표보다 많아야 집행합니다. 동률은 석방입니다."}</p>
                {game.phase === "verdict" && <div className="verdict-meter"><span className="execute" style={{ flex: Math.max(1, game.judgement_counts.execute) }}>처형 {game.judgement_counts.execute}</span><span className="spare" style={{ flex: Math.max(1, game.judgement_counts.spare) }}>석방 {game.judgement_counts.spare}</span></div>}
              </div>
              <Gavel size={30} />
            </div>
          )}
          {game.phase === "day" && currentSpeaker && (
            <details className="free-question-details"><summary><MessageCircle size={15} /><span>자유 질문과 발언 순서</span><small>{currentSpeaker.n}님 집중 발언</small></summary><section className="interrogation-stage" aria-label="자유 토론 집중 발언">
              <div className={`interrogation-photo avatar-photo avatar-${Math.max(0, currentSpeakerIndex) % 12}`}><span>ON AIR</span></div>
              <div className="interrogation-main">
                <div className="interrogation-heading"><span>OPEN DISCUSSION · ROUND {game.round}</span><b>{playerLabel(currentSpeaker.id, currentSpeaker.n)}님 집중 발언</b><em>{speakerRemaining}초</em></div>
                <div className="speaker-order">{game.interrogation_order.map((id, index) => { const player = game.players.find((item) => item.id === id); return <span key={id} className={id === game.speaker_id ? "active" : ""}>{index + 1}. {player?.n ?? "?"}</span>; })}</div>
                <div className="question-feed">{game.questions.length === 0 ? <p>아직 도착한 질문이 없습니다. 발언의 모순을 구체적으로 질문하세요.</p> : game.questions.map((question) => <p key={question.id}><b>{question.from}</b><span>{question.text}</span></p>)}</div>
                {isCurrentSpeaker ? (
                  <p className="interrogation-observer">위의 증언 대조실에서 공식 진술을 남길 수 있습니다. 자유 대화도 계속 열려 있습니다.</p>
                ) : game.me.alive ? (
                  <div className="interrogation-response">
                    <form onSubmit={submitQuestion}><input value={questionText} onChange={(event) => setQuestionText(event.target.value)} maxLength={100} placeholder={`${currentSpeaker.n}님에게 질문하기`} /><button aria-label="질문 보내기" disabled={!questionText.trim()}><Send size={14} /></button></form>
                    <div><span>나의 현재 판단</span>{(["trust", "hold", "suspect"] as const).map((stance) => <button key={stance} aria-pressed={game.me.reads[currentSpeaker.id] === stance} className={game.me.reads[currentSpeaker.id] === stance ? `active ${stance}` : stance} onClick={() => send({ t: "read", target: currentSpeaker.id, stance })}>{stance === "trust" ? "신뢰" : stance === "hold" ? "보류" : "의심"}</button>)}</div>
                  </div>
                ) : <div className="interrogation-observer">사망자는 질문과 판단에 참여할 수 없지만 모든 진술을 열람할 수 있습니다.</div>}
              </div>
            </section></details>
          )}
          {game.phase === "day" && (
            <details className="anonymous-tip-details"><summary><Radio size={15} /><span>익명 제보실</span><small>{game.tips.filter((tip) => tip.round === game.round).length}건 봉인</small></summary><section className="anonymous-tip-panel" aria-label="익명 제보실">
              <header>
                <div><Radio size={16} /><span><b>익명 제보실</b><small>AUTHOR SEALED · 이번 낮 1회</small></span></div>
                <em>{game.tips.filter((tip) => tip.round === game.round).length}건 봉인</em>
              </header>
              <p>출처는 공개되지 않습니다. 사실일 수도, 마피아가 흘린 함정일 수도 있습니다.</p>
              <div className="anonymous-tip-feed">
                {game.tips.filter((tip) => tip.round === game.round).length === 0
                  ? <span>아직 도착한 익명 제보가 없습니다.</span>
                  : game.tips.filter((tip) => tip.round === game.round).map((tip, index) => <article key={tip.id}><i>{String(index + 1).padStart(2, "0")}</i><b>익명 제보</b><span>{tip.text}</span></article>)}
              </div>
              {game.me.alive ? <form onSubmit={submitTip}><input value={tipText} onChange={(event) => setTipText(event.target.value)} maxLength={120} placeholder="사건 기록과 어긋나는 한 가지를 제보하세요" /><button disabled={!tipText.trim() || !game.me.can_tip}><LockKeyhole size={14} />{game.me.can_tip ? "제보 봉인" : "이미 봉인"}</button></form> : <small className="anonymous-tip-dead">사망자는 제보를 남길 수 없지만 도착한 내용을 열람할 수 있습니다.</small>}
            </section></details>
          )}
          {game.phase === "vote" && Object.keys(game.read_summary).length > 0 && (
            <section className="read-summary-panel"><header><Search size={16} /><span><b>심문 사전 판단 공개</b><small>투표 전까지 비공개였던 신뢰·의심 기록입니다. 다수의 판단이 진실을 보장하지는 않습니다.</small></span></header><div>{game.players.filter((player) => player.alive).map((player) => { const summary = game.read_summary[player.id] ?? { trust: 0, hold: 0, suspect: 0 }; return <article key={player.id}><b>{player.n}</b><span className="trust">신뢰 {summary.trust}</span><span>보류 {summary.hold}</span><span className="suspect">의심 {summary.suspect}</span></article>; })}</div></section>
          )}
          {["vote", "defense", "verdict", "result"].includes(game.phase) && (
            <details className="ballot-call">
              <summary>지목 내역 · {game.phase === "vote" ? `제출 ${game.decision_progress.completed}/${game.decision_progress.total}` : `${game.ballot_feed.length}표`}</summary>
              <div>{game.ballot_feed.length ? game.ballot_feed.map((entry, index) => <article key={entry.voter_id}><em>{String(index + 1).padStart(2, "0")}</em><b>{entry.voter}</b><ChevronRight size={12} /><span>{entry.target}</span></article>) : <p>{game.phase === "vote" ? "지목 투표 집계 중입니다." : "제출된 지목이 없습니다."}</p>}</div>
            </details>
          )}
          {game.phase === "gameover" && game.moments.length > 0 && (
            <section className="replay-panel"><header><Film size={17} /><span><b>결정적 장면 리플레이</b><small>주장과 판결이 어떻게 승부를 바꿨는지 시간순으로 복기합니다.</small></span></header><div>{game.moments.slice(-8).map((moment, index) => <article key={moment.id}><span>{String(index + 1).padStart(2, "0")}</span><div><small>{moment.kind.toUpperCase()} · DAY {moment.round}</small><p>{moment.text}</p></div></article>)}</div></section>
          )}
          {game.phase === "gameover" && game.awards.length > 0 && (
            <section className="case-awards"><header><Award size={18} /><span><b>자정의 사건 훈장</b><small>이번 판에서 만들어진 플레이 스타일 기록</small></span></header><div>{game.awards.map((award) => <article key={award.id}><Award size={20} /><span><small>{award.title}</small><b>{award.player}</b><p>{award.copy}</p></span></article>)}</div></section>
          )}
          {game.phase === "gameover" && <CaseReportPanel game={game} />}
          <div className="reaction-layer" aria-live="polite">{game.reactions.map((reaction, index) => <div key={reaction.id} style={{ left: `${12 + (index * 17) % 74}%`, animationDelay: `${(index % 3) * .08}s` }}><b>{reaction.emoji}</b><span>{reaction.from}</span></div>)}</div>
          <div className="player-grid">
            {game.players.map((player, index) => {
              const pressureCount = game.pressure_counts[player.id] ?? 0;
              return <PlayerCard key={player.id} player={player} index={index} self={player.id === game.me.id} host={player.id === game.host} accused={player.id === game.accused_id} selected={selected === player.id} selectable={targetPlayerIds.has(player.id)} speaking={player.id === game.speaker_id} suspicion={suspicionByPlayer.get(player.id) ?? 0} pressureCount={pressureCount} pressureMarkedByMe={game.me.pressure_target === player.id} canPressure={game.phase === "day" && game.me.alive && player.alive && player.id !== game.me.id && !game.me.pressure_target} mark={evidence[player.id] ?? 0} phase={game.phase} onSelect={() => setSelected(player.id)} onPressure={() => send({ t: "pressure", target: player.id })} />;
            })}
            {game.phase === "lobby" && Array.from({ length: Math.max(0, game.min_players - game.players.length) }).map((_, i) => <div className="empty-seat" key={i}><span>+</span><p>빈자리</p></div>)}
          </div>
          {game.phase === "lobby" && game.host === game.me.id && game.players.some((player) => player.id !== game.me.id) && <div className="host-roster-tools"><span>대기실에서 내보내기</span>{game.players.filter((player) => player.id !== game.me.id).map((player) => <button key={player.id} onClick={() => send({ t: "remove_seat", target: player.id })} aria-label={`${player.n} 대기실에서 내보내기`}><X size={11} />{player.n}</button>)}</div>}

          {selectedPlayer && ["night", "vote"].includes(game.phase) && <div className={`target-lock ${game.phase === "vote" ? "vote-lock" : ""}`}><div className={`target-lock-photo avatar-photo avatar-${Math.max(0, selectedPlayerIndex) % 12}`} /><Crosshair size={18} /><span><small>{game.phase === "vote" ? "피고 지목" : "밤 행동 대상"}</small><b>{playerLabel(selectedPlayer.id, selectedPlayer.n)}</b><em>{game.phase === "vote" ? "지목 대상" : refinedActionCopy}</em></span><button onClick={() => setSelected(null)} aria-label="선택 대상 해제"><X size={15} /></button></div>}
          <div className="action-bar">
            {inviteAllowed && (
              <>
                <div><b>현재 {readySeats}명 · 최소 {game.min_players}명 · 사람 준비 {readyHumans}/{humanCount}</b><span>{unreadyPlayers.length ? `${unreadyPlayers.map((player) => player.n).slice(0, 3).join(", ")}님 준비 대기` : lobbyDirective}</span></div>
                {game.host === game.me.id && <div className="pace-switch"><button aria-pressed={game.pace === "quick"} className={game.pace === "quick" ? "active" : ""} onClick={() => send({ t: "pace", pace: "quick" })}><TimerReset size={14} />퀵</button><button aria-pressed={game.pace === "classic"} className={game.pace === "classic" ? "active" : ""} onClick={() => send({ t: "pace", pace: "classic" })}>클래식</button></div>}
                {game.host === game.me.id && <div className="bot-fill-switch"><Bot size={14} /><span>AI 포함 총원</span>{[4, 6, 8].map((target) => <button key={target} disabled={target < humanCount} aria-pressed={readySeats === target} className={readySeats === target ? "active" : ""} onClick={() => send({ t: "fill_bots", target })}>{target}</button>)}</div>}
                <button className="secondary-button" onClick={() => setInviteOpen(true)}><UserPlus size={17} />친구 초대</button>
                {game.host !== game.me.id && <button className="secondary-button" onClick={() => send({ t: "ready" })}>{me?.ready ? <Check size={17} /> : <ShieldQuestion size={17} />}{me?.ready ? "준비 취소" : "준비하기"}</button>}
                {game.host === game.me.id && <button className="primary-button compact start-game-button" disabled={readySeats < game.min_players || unreadyPlayers.length > 0} onClick={() => send({ t: "start" })}><Skull size={17} /><span>{unreadyPlayers.length ? `${unreadyPlayers.length}명 준비 대기` : "게임 시작"}</span></button>}
              </>
            )}
            {game.phase === "night" && game.me.alive && ["mafia", "doctor", "detective", "bodyguard"].includes(role) && (
              <><div><b>{refinedActionCopy}을 선택하세요</b><span>마감 전 변경 가능 · 전원 제출 시 조기 종료 가능</span></div><button className="primary-button compact seal-button" disabled={!selected} onClick={() => commitDecision("action")}><LockKeyhole size={17} />{game.me.action_target ? "명령 변경" : "명령 봉인"}</button></>
            )}
            {game.phase === "night" && (!game.me.alive || role === "citizen" || role === "trickster") && <div><b>도시가 잠들었습니다</b><span>{game.me.alive ? "아침이 올 때까지 눈을 감고 기다리세요." : "남은 플레이어들의 밤을 지켜보고 있습니다."}</span></div>}
            {game.phase === "vote" && game.me.alive && <><div><b>변론을 들을 피고를 지목하세요</b><span>투표 완료 {game.decision_progress.completed}/{game.decision_progress.total} · 마감 전 변경 가능 · 전원 제출 시 조기 종료 가능. 기권과 미제출은 지목 수에서 제외합니다.</span></div><button className={game.me.vote_target === "skip" ? "secondary-button judgement-selected" : "secondary-button"} aria-pressed={game.me.vote_target === "skip"} onClick={commitSkip}>기권</button><button className="danger-button seal-button" disabled={!selected} onClick={() => commitDecision("vote")}><LockKeyhole size={17} />{game.me.vote_target ? "투표 변경" : "투표 봉인"}</button></>}
            {game.phase === "day" && game.me.alive && <div><b>{isCurrentSpeaker ? "당신이 현재 집중 발언자입니다" : `${currentSpeaker?.n ?? "다음 참가자"}님 집중 발언 중`}</b><span>{isCurrentSpeaker ? "모두 들을 수 있습니다. 핵심 주장을 봉인하세요." : "자유롭게 반박하면서 질문과 개인 판단도 따로 기록하세요."}</span></div>}
            {game.phase === "dawn" && game.me.can_leave_will && <form className="will-form" onSubmit={submitWill}><div><b>마지막 유언 1회</b><span>다음 토론에 남길 마지막 단서를 작성하세요.</span></div><input value={willText} onChange={(event) => setWillText(event.target.value)} maxLength={120} placeholder="마지막으로 시민에게 남길 말" /><button className="danger-button" disabled={!willText.trim()}><Skull size={16} />유언 공개</button></form>}
            {game.phase === "defense" && <div><b>{isAccused ? "당신의 최후 변론" : `${accusedPlayer?.n ?? "피고"}의 최후 변론`}</b><span>{isAccused ? "채팅창에서 마지막 진술을 남기세요." : "지금은 피고만 발언할 수 있습니다."}</span></div>}
            {game.phase === "verdict" && game.me.alive && !isAccused && <><div><b>도시의 최종 판결</b><span>판결 완료 {game.decision_progress.completed}/{game.decision_progress.total} · 마감 전 변경 가능 · 전원 제출 시 조기 종료 가능. 미제출 표는 제외합니다.</span></div><button className={game.me.judgement === false ? "secondary-button judgement-selected" : "secondary-button"} aria-pressed={game.me.judgement === false} onClick={() => commitJudgement(false)}><ShieldCheck size={17} />석방</button><button className={game.me.judgement === true ? "danger-button judgement-selected" : "danger-button"} aria-pressed={game.me.judgement === true} onClick={() => commitJudgement(true)}><Gavel size={17} />처형</button></>}
            {game.phase === "verdict" && (!game.me.alive || isAccused) && <div><b>판결 집계 중</b><span>{isAccused ? "도시가 당신의 운명을 결정하고 있습니다." : "생존한 시민의 판결을 기다리고 있습니다."}</span></div>}
            {["reveal", "dawn", "result"].includes(game.phase) && <div><b>{game.story.at(-1)}</b><span>잠시 후 다음 단계로 넘어갑니다.</span></div>}
            {game.phase === "gameover" && <><div><b>{game.winner === "mafia" ? "마피아 팀 승리" : game.winner === "trickster" ? "광대 단독 승리" : "시민 팀 승리"}</b><span>{getEndingLine(game)}</span></div><button className="secondary-button" onClick={() => setCaseOpen(true)}><BookOpen size={17} />사건 복기</button><button className="secondary-button" onClick={() => createPoster("result")}><Share2 size={17} />리포트 이미지</button><button type="button" className="secondary-button" onClick={() => cancelJoin(true)}>홈으로</button>{game.host === game.me.id && <button className="primary-button compact" onClick={() => send({ t: "rematch" })}><RotateCcw size={17} />같은 멤버로 다시 하기</button>}</>}
          </div>
        </section>

        <aside className="comms-panel">
          <div className="story-card">
            <div className="story-card-head"><div className="panel-label">CASE INVESTIGATION</div><button onClick={() => setCaseOpen(true)}><BookOpen size={13} />전체 기록</button></div>
            {caseNarrative && activeChapter && <NarrativeRail game={game} narrative={caseNarrative} chapter={activeChapter} />}
            <div className="ai-director"><div><Radio size={14} /><b>현장 지휘실 · 다음 수사</b><i /></div><p>{game.phase === "gameover" ? getEndingLine(game) : game.guide}</p></div>
             {game.director_beats.length > 0 && <DirectorBeatCard beats={game.director_beats} />}
             {(game.mode === "solo" || game.case_mode === "first") && game.ai_social && <AISocialPanel entries={game.ai_social} />}
            <div className="forensic-board">
              <header><Search size={14} /><span><b>현장 감식 단서</b><small>{game.clues.length ? `${game.clues.length}개 확보 · 범인을 포함한 후보군` : "첫 번째 사건 보고를 기다리는 중"}</small></span></header>
              {game.clues.length ? <div>{game.clues.slice(-3).reverse().map((clue) => <article key={clue.id}><span>{clue.code}</span><b>{clue.title}</b><p>{clue.detail}</p><small>{clue.outcome} · DAY {clue.round}</small></article>)}</div> : <p className="forensic-empty">밤의 습격이 발생하면 감식반이 범인을 포함한 용의자 묶음을 공개합니다.</p>}
            </div>
            {game.public_leads.length > 0 && <div className="public-leads"><header><LockKeyhole size={14} /><span><b>플레이어 공개 제보</b><small>진위가 검증되지 않았습니다. 확정 기록과 구분해 읽으세요.</small></span></header>{game.public_leads.slice(-4).reverse().map((lead) => <article key={lead.id}><span>{lead.owner} 공개</span><b>{lead.title}</b><p>{lead.detail}</p></article>)}</div>}
            <div className="story-list">{game.story.slice(-5).map((line, i) => <div key={`${line}-${i}`} className={i === Math.min(4, game.story.length - 1) ? "latest" : ""}><span>{String(Math.max(0, game.story.length - 5) + i + 1).padStart(2, "0")}</span><p>{line}</p></div>)}</div>
            {game.phase === "gameover" && <div className="case-file"><b>사건 파일 · 최종 배역</b><div>{game.players.filter((p) => p.role).map((p) => <span key={p.id}>{p.n} — {p.role ? ROLE_META[p.role].name : "?"} · {p.score}점</span>)}</div></div>}
          </div>
          <div className="chat-card">
            <div className={`voice-chat-bar ${voiceConnection.connectedPeers > 0 ? "connected" : ""}`}>
              <div><Headphones size={16} /><span><b>{voiceChannelName}</b><small data-testid="voice-status" data-connection-state={voiceConnection.state} data-connected-peers={voiceConnection.connectedPeers} role="status" aria-live="polite" aria-label="음성 연결 상태">{voiceChatOn ? `${voicePermissionLabel} · ${voiceConnectionLabel}` : "텍스트만으로도 끝까지 참여할 수 있어요"}</small></span></div>
              {voiceChatOn && voiceConnection.audiblePeers?.length ? <span className="audible-peers">음성 감지 · {game.players.filter((player) => voiceConnection.audiblePeers?.includes(player.id)).map((player) => player.n).join(", ")}</span> : null}
              <div className="voice-chat-actions">
                {voiceChatOn && <button onClick={() => setMicMuted((muted) => !muted)} disabled={!voiceCanSpeak || status !== "open"} aria-pressed={!micMuted && voiceCanSpeak && status === "open"} aria-label={micMuted ? "마이크 켜기" : "마이크 끄기"}>{micMuted || !voiceCanSpeak ? <MicOff size={15} /> : <Mic size={15} />}</button>}
                <button className={voiceChatOn ? "leave" : "join"} onClick={() => void toggleVoiceChat()}>{voiceChatOn ? <><PhoneOff size={14} />나가기</> : <><Mic size={14} />음성 참여</>}</button>
              </div>
              {voiceChatOn && <div className="voice-connection-detail"><small>{voiceConnection.relayConfigured ? "중계 서버 사용 가능" : "직접 연결 모드 · 회사·학교망 등에서는 연결이 제한될 수 있습니다."}</small><div><button data-testid="voice-retry" type="button" disabled={status !== "open"} onClick={() => void voiceRoomRef.current?.retry()}><RotateCcw size={14} />음성 다시 연결</button>{voiceConnection.playbackBlocked && <button data-testid="voice-unlock" type="button" onClick={() => void voiceRoomRef.current?.resumePlayback()}><Volume2 size={14} />음성 재생</button>}</div></div>}
            </div>
            {ghostChannel && <button type="button" className="chat-channel" onClick={() => setReadPublic(!readPublic)}>{readingPublic ? "유령 대화로 돌아가기" : "생존자 대화 읽기"}</button>}
            {blockedPlayers.map((id) => {
              const name = game.players.find((p) => p.id === id)?.n ?? channelChat.find((msg) => msg.from_id === id)?.from;
              return name && <button className="chat-channel" key={id} onClick={() => blockPlayer(id, name)}>{name} 차단 해제</button>;
            })}
            <div className="chat-title"><div><MessageCircle size={16} /><b>{readingPublic ? "생존자 대화 · 읽기 전용" : ghostChannel ? "유령 전용 비밀 대화" : game.phase === "night" && role === "mafia" ? "마피아 비밀 채팅" : game.phase === "day" ? "자유 토론 채널" : "테이블 대화"}</b></div><span>{canChat ? (game.phase === "day" && isCurrentSpeaker ? "집중 발언 중" : "대화 가능") : "침묵 중"}</span></div>
            <div className="chat-scroll" ref={chatScrollRef} role="log" aria-label="대화 기록" aria-live="off" tabIndex={0} onScroll={(event) => {
              const scroll = event.currentTarget;
              const atBottom = scroll.scrollHeight - scroll.scrollTop - scroll.clientHeight < 48;
              chatAtBottomRef.current = atBottom;
              if (atBottom) { setHasNewChat(false); setSeenChatId(channelChat.at(-1)?.id ?? null); }
            }}>
              {visibleChat.length === 0 && <div className="empty-chat"><MessageCircle size={24} /><b>아직 대화가 없습니다</b><span>{canChat ? "첫 번째 진술을 남겨 보세요." : "대화가 시작되면 이곳에 기록됩니다."}</span></div>}
              {visibleChat.map((msg) => <div className={`chat-message ${msg.from_id === game.me.id ? "mine" : ""}`} key={msg.id}><header><b>{msg.visibility === "mafia" && "비밀 · "}{playerLabel(msg.from_id, msg.from)}</b><time dateTime={new Date(msg.at).toISOString()}>{new Date(msg.at).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false })}</time>{msg.from_id && msg.from_id !== game.me.id && <span><button onClick={() => setReportTarget({ id: msg.from_id!, name: msg.from })} aria-label={`${msg.from} 신고`}><Flag size={12} />신고</button><button onClick={() => blockPlayer(msg.from_id!, msg.from)} aria-label={`${msg.from} 차단`}><Ban size={12} />차단</button></span>}</header><p>{msg.text}</p></div>)}
            </div>
            {hasNewChat && <button className="chat-latest" type="button" onClick={showLatestChat}><MessageCircle size={14} />새 대화 {channelUnreadCount > 0 ? `${channelUnreadCount}개 · ` : ""}최신 대화로 이동<ChevronRight size={14} /></button>}
            {canReact && <div className="reaction-dock" aria-label="빠른 리액션">{REACTION_EMOJIS.map((emoji) => <button key={emoji} onClick={() => send({ t: "react", emoji })} aria-label={`${emoji} 리액션 보내기`}>{emoji}</button>)}</div>}
            <form className="chat-form" onSubmit={submitChat}><label className="sr-only" htmlFor="table-chat-input">{readingPublic ? "생존자 대화 · 읽기 전용" : ghostChannel ? "유령 비밀 메시지" : game.phase === "night" && role === "mafia" ? "마피아 비밀 메시지" : "테이블 메시지"}</label><input id="table-chat-input" value={chatText} onChange={(e) => setChatText(e.target.value)} onCompositionStart={() => { chatComposingRef.current = true; }} onCompositionEnd={() => { chatComposingRef.current = false; }} onKeyDown={(event) => { if (event.key === "Enter" && (event.nativeEvent.isComposing || event.nativeEvent.keyCode === 229 || chatComposingRef.current)) event.preventDefault(); }} disabled={!canChat} placeholder={readingPublic ? "읽기 전용" : ghostChannel ? "생존자에게 전송되지 않는 유령 대화" : canChat ? (game.phase === "day" ? "발언은 공개 기록으로 남습니다" : "메시지를 입력하세요") : !game.me.alive || role === "spectator" ? "관전 중 · 생존자 대화는 읽기 전용" : "지금은 말할 수 없습니다"} maxLength={160} /><button type="submit" disabled={!canChat || !chatText.trim()} aria-label="메시지 전송"><Send size={18} /></button></form>
          </div>
        </aside>
      </div>
      <div className={`mobile-command-dock command-${game.phase}`}>
        <span><small>{PHASE_META[game.phase][0]} · {remaining > 0 ? `${remaining}초 남음` : game.phase === "lobby" ? "대기 중" : "사건 기록"}</small>{decision && <strong className="decision-receipt">{decision}</strong>}<b>{selectedPlayer && ["night", "vote"].includes(game.phase) ? `${playerLabel(selectedPlayer.id, selectedPlayer.n)} · ${game.phase === "night" ? refinedActionCopy : "지목 대상"}` : currentDirective}</b>{selectedPlayer && ["night", "vote"].includes(game.phase) && <em className="dock-target-status">{(game.phase === "night" ? game.me.action_target : game.me.vote_target) === selectedPlayer.id ? "마감 전 변경 가능" : "선택 중 · 봉인을 눌러 제출하세요."}</em>}</span>
        {game.phase === "lobby" && game.host === game.me.id && game.lobby_mode === "first" && humanCount === 1 ? <button className="primary solo-dock-button" onClick={() => send({ t: "first_start" })}><BookOpen size={15} />첫 사건 시작</button> : game.phase === "lobby" && game.host === game.me.id && game.lobby_mode === "solo" && humanCount === 1 ? <button className="primary solo-dock-button" onClick={() => send({ t: "solo_start" })}><Bot size={15} />혼자 사건 시작</button> : game.phase === "lobby" && game.host === game.me.id && <button className="primary" disabled={readySeats >= game.min_players && unreadyPlayers.length > 0} onClick={() => readySeats < game.min_players ? send({ t: "fill_bots", target: game.min_players }) : send({ t: "start" })}>{readySeats < game.min_players ? `AI ${game.min_players - readySeats}명 추가` : unreadyPlayers.length ? "준비 대기" : "게임 시작"}</button>}
        {game.phase === "lobby" && game.host !== game.me.id && <button className={me?.ready ? "" : "primary"} onClick={() => send({ t: "ready" })}>{me?.ready ? "준비 취소" : "준비하기"}</button>}
        {game.phase === "night" && game.me.alive && ["mafia", "doctor", "detective", "bodyguard"].includes(role) && <button className="primary" onClick={() => selected ? commitDecision("action") : focusTargets()}>{!selected ? "대상 선택" : game.me.action_target ? "명령 변경" : "명령 봉인"}</button>}
        {game.phase === "dawn" && <button className="primary" onClick={() => { setInvestigationTool("timeline"); setMobileTab("suspects"); }}>타임라인 복원</button>}
        {game.phase === "vote" && game.me.alive && <div><button aria-pressed={game.me.vote_target === "skip"} onClick={commitSkip}>기권</button><button className="danger" onClick={() => selected ? commitDecision("vote") : focusTargets()}>{!selected ? "용의자 선택" : game.me.vote_target ? "투표 변경" : "표 봉인"}</button></div>}
        {game.phase === "day" && <button onClick={focusCurrentObjective}>{!game.me.alive || role === "spectator" ? "기록 열람" : isCurrentSpeaker ? "내 진술 남기기" : "증언 대조"}</button>}
        {game.phase === "defense" && <button onClick={() => setMobileTab("talk")}>{isAccused ? "최후 변론" : "변론 듣기"}</button>}
        {game.phase === "verdict" && game.me.alive && !isAccused && <div><button aria-pressed={game.me.judgement === false} onClick={() => commitJudgement(false)}>석방</button><button aria-pressed={game.me.judgement === true} className="danger" onClick={() => commitJudgement(true)}>처형</button></div>}
        {game.phase === "gameover" && <div><button onClick={() => setCaseOpen(true)}>사건 복기</button>{game.host === game.me.id && <button className="primary" onClick={() => send({ t: "rematch" })}>같은 멤버로 다시</button>}</div>}
      </div>
      <nav className="mobile-game-nav" aria-label="모바일 게임 메뉴">
        <button aria-pressed={mobileTab === "case"} className={mobileTab === "case" ? "active" : ""} onClick={() => { if (mobileTab === "talk") setSeenChatId(channelChat.at(-1)?.id ?? null); setMobileTab("case"); }}><BookOpen size={19} /><span>사건</span>{game.clues.length > 0 && <i>{game.clues.length}</i>}</button>
        <button aria-pressed={mobileTab === "suspects"} className={mobileTab === "suspects" ? "active" : ""} onClick={() => { if (mobileTab === "talk") setSeenChatId(channelChat.at(-1)?.id ?? null); setMobileTab("suspects"); }}><Search size={19} /><span>수사</span></button>
        <button aria-pressed={mobileTab === "talk"} className={mobileTab === "talk" ? "active" : ""} onClick={() => { setMobileTab("talk"); setSeenChatId(channelChat.at(-1)?.id ?? null); }}><MessageCircle size={19} /><span>대화</span>{unreadChatCount > 0 && <i>{Math.min(9, unreadChatCount)}</i>}</button>
        <button aria-pressed={mobileTab === "role"} className={mobileTab === "role" ? "active" : ""} onClick={() => { if (mobileTab === "talk") setSeenChatId(channelChat.at(-1)?.id ?? null); setMobileTab("role"); }}><ShieldQuestion size={19} /><span>{!game.me.alive && role !== "mafia" ? "사후 수사" : "내 정보"}</span></button>
      </nav>
      {tutorialOpen && <TutorialModal step={tutorialStep} setStep={setTutorialStep} onClose={closeTutorial} />}
      {inviteOpen && inviteAllowed && <InviteModal room={room} online={game.players.filter((player) => player.connected).length} copied={copied} failed={inviteError} link={inviteLink()} onClose={() => setInviteOpen(false)} onCopy={copyInvite} onShare={shareInvite} onPoster={() => createPoster("invite")} />}
      {caseOpen && <CaseFileModal game={game} room={room} onClose={() => setCaseOpen(false)} onCopy={copyCaseFile} />}
      {rankingOpen && <RankingModal entries={leaderboard} signedIn={Boolean(identity)} onClose={() => setRankingOpen(false)} />}
      {passportOpen && <PassportModal passport={passport} signedIn={Boolean(identity)} onClose={() => setPassportOpen(false)} />}
      {settingsOpen && <SettingsModal voiceOn={voiceOn} soundOn={soundOn} onVoice={toggleVoice} onSound={toggleSound} onLegal={setLegalPage} onClose={() => setSettingsOpen(false)} />}
      {legalPage && <LegalModal page={legalPage} onClose={() => setLegalPage(null)} />}
      {reportTarget && <ReportModal target={reportTarget.name} reason={reportReason} setReason={setReportReason} onSubmit={submitReport} onBlock={() => { blockPlayer(reportTarget.id, reportTarget.name); setReportTarget(null); }} onClose={() => setReportTarget(null)} />}
      <footer><span>BLACK MIDNIGHT / IMMERSIVE CASE SYSTEM</span><span>실시간 관제 · 역할 작전 지시 · 효과음 · 개인 추리 보드</span></footer>
    </main>
  );
}

function DeductionMatrix({ game, suspicion, marks, selected, onSelect, onMark, onOpenEvidence }: {
  game: GameState;
  suspicion: Map<string, number>;
  marks: Record<string, -1 | 0 | 1>;
  selected: string | null;
  onSelect: (playerId: string) => void;
  onMark: (playerId: string, mark: -1 | 1) => void;
  onOpenEvidence: () => void;
}) {
  const rows = useMemo(() => game.players
    .filter((player) => player.id !== game.me.id && (player.alive || game.phase === "gameover"))
    .map((player) => {
      const clueHits = game.clues.filter((clue) => clue.suspect_ids.includes(player.id)).length;
      const leadHits = game.public_leads.filter((lead) => lead.suspect_id === player.id).length;
      const theories = game.theory_board.filter((theory) => theory.target_id === player.id).length;
      const claims = game.claims.filter((claim) => claim.speaker_id === player.id).length;
      const mark = marks[player.id] ?? 0;
      const heat = Math.max(0, Math.min(100, (suspicion.get(player.id) ?? 0) + theories * 8 + (mark === -1 ? 18 : mark === 1 ? -14 : 0)));
      return { player, clueHits, leadHits, theories, claims, mark, heat };
    })
    .sort((a, b) => b.heat - a.heat || b.clueHits - a.clueHits || a.player.n.localeCompare(b.player.n, "ko")),
  [game, marks, suspicion]);
  const priorityCount = rows.filter((row) => row.heat >= 60).length;

  return (
    <section className="deduction-matrix" aria-label="용의자 추론 매트릭스">
      <header>
        <div><Search size={17} /><span><small>LIVE DEDUCTION MATRIX</small><b>용의자 추론 맵</b></span></div>
        <p>감식 단서, 공개 증거, 봉인 가설과 나의 판단을 한 줄에서 비교하세요.</p>
        <button type="button" onClick={onOpenEvidence}><Link2 size={14} />증거 고리 만들기</button>
      </header>
      <div className="deduction-summary">
        <span><i className="forensic" />감식 후보</span><span><i className="lead" />공개 증거</span><span><i className="theory" />봉인 가설</span><em>{priorityCount ? `${priorityCount}명 집중 조사` : "아직 결정적 우선순위 없음"}</em>
      </div>
      <div className="deduction-table" role="table" aria-label="용의자별 공개 신호 비교">
        <div className="deduction-row deduction-head" role="row"><span>용의자</span><span>감식</span><span>증거</span><span>가설</span><span>진술</span><span>내 판단</span><span>수사 열기</span></div>
        {rows.map(({ player, clueHits, leadHits, theories, claims, mark, heat }) => {
          const playerIndex = Math.max(0, game.players.findIndex((item) => item.id === player.id));
          const signal = heat >= 60 ? "priority" : heat >= 32 ? "watch" : "quiet";
          return (
            <div className={`deduction-row ${selected === player.id ? "selected" : ""}`} role="row" key={player.id}>
              <span className="deduction-suspect"><i className={`avatar-photo avatar-${playerIndex % 12}`} /><span><b>{player.n}</b><small>{player.alive ? (signal === "priority" ? "집중 조사" : signal === "watch" ? "관찰 필요" : "낮은 신호") : "사망"}</small></span></span>
              <span className={clueHits ? "has-signal" : ""}><b>{clueHits}</b><small>건</small></span>
              <span className={leadHits ? "has-signal" : ""}><b>{leadHits}</b><small>건</small></span>
              <span className={theories ? "has-signal theory" : ""}><b>{theories}</b><small>건</small></span>
              <span><b>{claims}</b><small>회</small></span>
              <span className="deduction-mark"><button type="button" className={mark === 1 ? "safe active" : "safe"} aria-pressed={mark === 1} onClick={() => onMark(player.id, 1)}>신뢰</button><button type="button" className={mark === -1 ? "suspect active" : "suspect"} aria-pressed={mark === -1} onClick={() => onMark(player.id, -1)}>의심</button></span>
              <span className="deduction-focus"><button type="button" className={selected === player.id ? "active" : ""} onClick={() => onSelect(player.id)}><Crosshair size={13} />{selected === player.id ? "선택됨" : "집중"}</button><i><b style={{ width: `${heat}%` }} /></i></span>
            </div>
          );
        })}
        {rows.length === 0 && <p className="deduction-empty">비교할 용의자가 없습니다.</p>}
      </div>
      <footer><ShieldQuestion size={13} /><span>이 수치는 공개된 신호의 밀도입니다. 유죄 판정이 아니므로 반드시 진술과 타임라인을 함께 확인하세요.</span></footer>
    </section>
  );
}

function NarrativeSceneCard({ game, narrative, chapter, narrativeLine }: { game: GameState; narrative: CaseNarrative; chapter: CaseNarrative["chapters"][number]; narrativeLine: string }) {
  const chapterIndex = narrative.chapters.findIndex((item) => item.id === chapter.id);
  return (
    <section className={`narrative-scene-card narrative-scene-${chapter.id}`} aria-label="현재 사건 장면">
      <div className="narrative-scene-top"><span>{game.mode === "solo" ? "SOLO CASE · " : ""}{chapter.label}</span><small>{narrative.codename} · {String(chapterIndex + 1).padStart(2, "0")} / {String(narrative.chapters.length).padStart(2, "0")}</small></div>
      <div className="narrative-scene-copy"><b>{game.phase === "gameover" ? "사건의 마지막 문장" : chapter.title}</b><p>{game.phase === "gameover" ? getEndingLine(game) : narrativeLine}</p></div>
      <div className="narrative-scene-steps" aria-label="사건 챕터 진행">
        {narrative.chapters.map((item, index) => <i key={item.id} className={index < chapterIndex ? "done" : index === chapterIndex ? "active" : ""} title={item.label} />)}
      </div>
    </section>
  );
}

function NarrativeRail({ game, narrative, chapter }: { game: GameState; narrative: CaseNarrative; chapter: CaseNarrative["chapters"][number] }) {
  const chapterIndex = narrative.chapters.findIndex((item) => item.id === chapter.id);
  return (
    <section className="narrative-rail" aria-label="사건 서사 진행">
      <header><div><span>CASE NARRATIVE</span><b>{narrative.codename}</b></div><small>CHAPTER {chapterIndex + 1} / {narrative.chapters.length}</small></header>
      <p className="narrative-motif">“{game.phase === "lobby" ? narrative.prologue : narrative.motif}”</p>
      <div className="narrative-rail-steps">{narrative.chapters.map((item, index) => <div key={item.id} className={index < chapterIndex ? "done" : index === chapterIndex ? "active" : ""}><i /><span>{item.label.replace(/^CHAPTER \d+ · /, "")}</span></div>)}</div>
    </section>
  );
}

function TutorialModal({ step, setStep, onClose, onStart }: { onStart?: () => void; step: number; setStep: (step: number) => void; onClose: () => void }) {
  const scene = TUTORIAL_SCENES[step];
  const SceneIcon = scene.icon;
  return (
    <div className="tutorial-backdrop" role="dialog" aria-modal="true" aria-label="플레이 가이드">
      <div className={`tutorial-film scene-${step + 1}`}>
        <div className="tutorial-city" />
        <div className="tutorial-shade" />
        <button className="tutorial-close" onClick={onClose} aria-label="튜토리얼 닫기"><X size={18} /></button>
        <div className="tutorial-copy">
          <div className="tutorial-icon"><SceneIcon size={26} /></div>
          <span>{scene.tag}</span>
          <h2>{scene.title}</h2>
          <p>{scene.copy}</p>
        </div>
        <div className="tutorial-controls">
          <button aria-label="이전 장면" onClick={() => setStep(Math.max(0, step - 1))} disabled={step === 0}><ChevronLeft size={18} /></button>
          <div aria-label="장면 선택">{TUTORIAL_SCENES.map((_, index) => <button key={index} className={index === step ? "active" : ""} onClick={() => setStep(index)} aria-label={`${index + 1}번째 장면 보기`} aria-current={index === step ? "step" : undefined} />)}</div>
          <span className="sr-only" aria-live="polite" aria-atomic="true">{step + 1} / {TUTORIAL_SCENES.length}번째 장면</span>
          <button aria-label="다음 장면" onClick={() => setStep(step + 1)} disabled={step === TUTORIAL_SCENES.length - 1}><ChevronRight size={18} /></button>
          <footer style={{visibility: step === TUTORIAL_SCENES.length - 1 ? "visible" : "hidden"}}>
            <button onClick={onClose}>안내 닫기</button>
            {onStart && <button onClick={onStart}>첫 사건 시작</button>}
          </footer>
        </div>
      </div>
    </div>
  );
}

function InviteModal({ room, online, copied, failed, link, onClose, onCopy, onShare, onPoster }: { room: string; online: number; copied: boolean; failed: boolean; link: string; onClose: () => void; onCopy: () => void; onShare: () => void; onPoster: () => void }) {
  return (
    <div className="invite-backdrop" role="dialog" aria-modal="true" aria-label="친구 초대">
      <div className="invite-modal">
        <button className="invite-close" onClick={onClose} aria-label="친구 초대 닫기"><X size={18} /></button>
        <div className="invite-visual"><div><span>PRIVATE INVITATION</span><b>검은 자정</b><small>{online}명이 자정의 테이블에서 기다리는 중</small></div></div>
        <div className="invite-content">
          <span>ROOM CODE</span>
          <h2>{room}</h2>
            <p role="status">{failed ? "링크를 복사하거나 공유할 수 없습니다. 아래 주소를 선택해 직접 복사하세요." : copied ? "초대 링크를 복사했습니다." : "친구가 링크에서 이름을 입력하고 필수 항목에 동의하면 이 방에 참가합니다."}</p>
            {failed && <input className="invite-fallback" aria-label="초대 링크" readOnly value={link} onFocus={(event) => event.currentTarget.select()} />}
          <button className="primary-button" onClick={onShare}><Share2 size={17} />휴대폰으로 친구 초대</button>
          <div className="invite-actions"><button onClick={onCopy}>{copied ? <Check size={16} /> : <Clipboard size={16} />}{copied ? "복사 완료" : "초대 링크 복사"}</button><button onClick={onPoster}><Download size={16} />초대장 이미지</button></div>
        </div>
      </div>
    </div>
  );
}

function CaseFileModal({ game, room, onClose, onCopy }: { game: GameState; room: string; onClose: () => void; onCopy: () => void }) {
  const narrative = getCaseNarrative(game.case_profile.id);
  return (
    <div className="case-backdrop" role="dialog" aria-modal="true" aria-label="전체 사건 기록">
      <section className="case-modal">
        <header><div><span>BLACK MIDNIGHT / ARCHIVE · {narrative.codename}</span><h2>사건 파일</h2><p>ROOM {room} · DAY {game.round || 0} · {game.case_profile.location}</p></div><button onClick={onClose} aria-label="사건 기록 닫기"><X size={19} /></button></header>
        {game.phase === "gameover" && <MatchReview game={game} />}
        <div className="case-modal-grid">
          <aside><div className="case-seal"><Gavel size={26} /><span>{game.phase === "gameover" ? "CASE CLOSED" : "ACTIVE CASE"}</span></div><div className="case-prologue"><small>PROLOGUE · {game.case_profile.victim}</small><b>{game.case_profile.title}</b><p>{narrative.prologue}</p><em>{narrative.motif}</em></div><h3>용의자 기록</h3>{game.players.map((player, index) => <div className="case-suspect" key={player.id}><div className={`avatar-photo avatar-${index % 12}`} /><span><b>{player.n}</b><small>{game.phase === "gameover" && player.role ? ROLE_META[player.role].name : player.alive ? "생존 · 신원 미상" : "사망 · 신원 미상"}</small></span><em>{player.score} PTS</em></div>)}</aside>
          <article><div className="case-log-title"><span>FORENSIC EVIDENCE</span><b>{game.clues.length} CLUES</b></div>{game.clues.length > 0 && <div className="case-clue-grid">{game.clues.map((clue) => <div key={clue.id}><span>{clue.code}</span><b>{clue.title}</b><p>{clue.detail}</p><small>{clue.outcome}</small></div>)}</div>}{game.theory_board.length > 0 && <><div className="case-log-title theory-file-title"><span>CHAIN OF EVIDENCE</span><b>{game.theory_board.length} HYPOTHESES</b></div><div className="case-theory-grid">{[...game.theory_board].reverse().map((theory) => <div key={theory.id}><header><b>{theory.owner} → {theory.target}</b><em>{theory.status ? `${theory.matched_links ?? 0}/${theory.total_links ?? 3}` : "SEALED"}</em></header><p>{theory.clue_code} · {theory.clue_title}</p><p>{theory.fragment_time} · {theory.fragment_title}</p>{theory.explanation && <small>{theory.explanation}</small>}</div>)}</div></>}<div className="case-log-title timeline-title"><span>INCIDENT TIMELINE</span><b>{game.case_log.length} RECORDS</b></div><div className="case-log-scroll">{game.case_log.length === 0 && <p className="case-empty">아직 기록된 사건이 없습니다.</p>}{game.case_log.map((line, index) => <div key={`${line}-${index}`}><span>{String(index + 1).padStart(2, "0")}</span><p>{line}</p></div>)}</div><button className="secondary-button case-copy" onClick={onCopy}><Clipboard size={16} />전체 사건 기록 복사</button></article>
        </div>
      </section>
    </div>
  );
}

const LEGAL_COPY: Record<LegalPage, { kicker: string; title: string; intro: string; sections: { title: string; body: string }[] }> = {
  terms: { kicker: "TERMS OF SERVICE", title: "이용약관", intro: "검은 자정은 만 14세 이상을 위한 실시간 소셜 추리 게임입니다.", sections: [
    { title: "게임 이용", body: "닉네임과 채팅에 타인의 권리를 침해하는 내용을 사용할 수 없습니다. 게임 진행을 방해하거나 시스템을 악용하면 이용이 제한될 수 있습니다." },
    { title: "사용자 콘텐츠", body: "플레이어는 자신이 전송한 채팅과 음성에 책임을 집니다. 신고된 콘텐츠는 안전한 운영과 분쟁 대응을 위해 검토될 수 있습니다." },
    { title: "서비스 변경", body: "공정성과 안정성을 위해 규칙, 콘텐츠, 운영 정책이 업데이트될 수 있으며 중요한 변경은 앱 또는 저장소에서 알립니다." },
  ] },
  privacy: { kicker: "PRIVACY", title: "개인정보 처리 안내", intro: "게임 진행에 필요한 최소한의 정보만 처리합니다.", sections: [
    { title: "처리 정보", body: "닉네임, 익명 플레이어 식별키, 게임 점수, 신고 내용이 처리됩니다. 음성은 WebRTC로 참가자 사이에 실시간 전송되며 서버에 녹음하거나 저장하지 않습니다." },
    { title: "대화와 복구", body: "재접속을 위해 방 상태·좌석 키·역할·대화·신고를 저장합니다. 공개·마피아 대화는 합계 최근 40건, 사후 수사실은 80건까지 권한에 따라 보여 줍니다." },
    { title: "보관과 삭제", body: "방은 마지막 저장 후 기본 24시간이 지나면 만료되고 서버 정리 때 삭제됩니다. 서버가 꺼져 있으면 삭제가 늦어질 수 있습니다. 만료 안내용 코드는 이후 최대 1시간 기억합니다." },
    { title: "회원과 기기 기록", body: "회원 점수·XP·결과 요약은 별도 보관하고 랭킹에 이름과 최고점이 공개될 수 있습니다. 기기에는 이름·방 코드·좌석 키·설정·차단 목록·게스트 전적을 저장합니다." },
    { title: "권한", body: "마이크 권한은 음성 채팅에 참여할 때만 요청합니다. 권한을 거부해도 텍스트 게임은 계속 이용할 수 있습니다." },
  ] },
  community: { kicker: "COMMUNITY SAFETY", title: "커뮤니티 가이드", intro: "거짓말은 역할 안에서만, 존중은 항상 지켜주세요.", sections: [
    { title: "금지 행위", body: "혐오·차별·성적 괴롭힘, 위협, 개인정보 공개, 스팸, 고의적인 게임 방해는 허용되지 않습니다." },
    { title: "신고와 차단", body: "대화 작성자 옆 신고 버튼으로 운영 검토를 요청하고 차단 버튼으로 해당 사용자의 채팅과 음성을 즉시 숨길 수 있습니다." },
    { title: "안전한 플레이", body: "불쾌하거나 위험한 상황에서는 방을 나가고, 현실의 긴급 상황은 지역 응급기관 또는 경찰에 연락하세요." },
  ] },
};

function LegalModal({ page, onClose }: { page: LegalPage; onClose: () => void }) {
  const content = LEGAL_COPY[page];
  return <div className="safety-backdrop" role="dialog" aria-modal="true" aria-label={content.title}><section className="safety-modal"><button className="safety-close" aria-label="닫기" onClick={onClose}><X size={18} /></button><header><FileText size={25} /><small>{content.kicker}</small><h2>{content.title}</h2><p>{content.intro}</p></header><div className="legal-sections">{content.sections.map((section) => <article key={section.title}><b>{section.title}</b><p>{section.body}</p></article>)}</div><button className="primary-button" onClick={onClose}>확인</button></section></div>;
}

function SettingsModal({ voiceOn, soundOn, onVoice, onSound, onLegal, onClose }: { voiceOn: boolean; soundOn: boolean; onVoice: () => void; onSound: () => void; onLegal: (page: LegalPage) => void; onClose: () => void }) {
  return <div className="safety-backdrop" role="dialog" aria-modal="true" aria-label="게임 설정"><section className="safety-modal"><button className="safety-close" aria-label="닫기" onClick={onClose}><X size={18} /></button><header><Settings size={25} /><small>OPERATIONS</small><h2>게임 설정</h2><p>몰입도와 접근성, 운영 정책을 한곳에서 관리합니다.</p></header><div className="settings-list"><button onClick={onVoice}><span><Volume2 size={17} /><b>진행 아나운서</b></span><em>{voiceOn ? "켜짐" : "꺼짐"}</em></button><button onClick={onSound}><span><Radio size={17} /><b>게임 효과음</b></span><em>{soundOn ? "켜짐" : "꺼짐"}</em></button><button onClick={() => onLegal("community")}><span><ShieldCheck size={17} /><b>커뮤니티 가이드</b></span><ChevronRight size={15} /></button><button onClick={() => onLegal("privacy")}><span><LockKeyhole size={17} /><b>개인정보 처리 안내</b></span><ChevronRight size={15} /></button><button onClick={() => onLegal("terms")}><span><FileText size={17} /><b>이용약관</b></span><ChevronRight size={15} /></button></div></section></div>;
}

function ReportModal({ target, reason, setReason, onSubmit, onBlock, onClose }: { target: string; reason: string; setReason: (reason: string) => void; onSubmit: (event: FormEvent) => void; onBlock: () => void; onClose: () => void }) {
  return <div className="safety-backdrop" role="dialog" aria-modal="true" aria-label={`${target} 신고`}><form className="safety-modal report-modal" onSubmit={onSubmit}><button type="button" className="safety-close" aria-label="닫기" onClick={onClose}><X size={18} /></button><header><Flag size={25} /><small>PLAYER SAFETY</small><h2>{target}님 신고</h2><p>신고는 운영 검토 대상으로 접수됩니다. 즉시 보이지 않게 하려면 차단도 함께 사용하세요.</p></header><label>신고 사유<select value={reason} onChange={(event) => setReason(event.target.value)}><option>괴롭힘 또는 혐오 발언</option><option>성적이거나 부적절한 콘텐츠</option><option>개인정보 노출 또는 위협</option><option>스팸 또는 고의적인 게임 방해</option><option>기타 운영 정책 위반</option></select></label><div className="report-actions"><button type="button" className="secondary-button" onClick={onBlock}><Ban size={15} />즉시 차단</button><button className="danger-button"><Flag size={15} />신고 접수</button></div></form></div>;
}

function RankingModal({ entries, signedIn, onClose }: { entries: LeaderboardEntry[] | null | undefined; signedIn: boolean; onClose: () => void }) {
  return (
    <div className="ranking-backdrop" role="dialog" aria-modal="true" aria-label="명예의 전당">
      <section className="ranking-modal">
        <button className="ranking-close" onClick={onClose} aria-label="랭킹 닫기"><X size={19} /></button>
        <header><Trophy size={28} /><span>BLACK MIDNIGHT / SEASON RANKING</span><h2>명예의 전당</h2><p>로그인한 수사관의 최고 점수 상위 10명을 보여줍니다.</p></header>
        <div className="ranking-list">{entries === undefined && <p role="status">랭킹을 불러오는 중…</p>}{entries === null && <p role="alert">랭킹을 불러오지 못했습니다. 닫고 다시 열어 주세요.</p>}{entries?.length === 0 && <div className="ranking-empty">아직 기록된 요원이 없습니다.<br />첫 번째 사건을 해결해 이름을 남겨보세요.</div>}{entries?.slice(0, 10).map((entry, index) => <div className={index < 3 ? `podium rank-${index + 1}` : ""} key={`${entry.name}-${index}`}><b>{String(index + 1).padStart(2, "0")}</b><span><strong>{entry.name}</strong><small>{new Date(entry.updated_at).toLocaleDateString("ko-KR")} 갱신</small></span><em>{entry.best_score} PTS</em></div>)}</div>
        {!signedIn && <a className="ranking-signin" href={signInHref(location.search ? undefined : "/?view=ranking")}>로그인하고 내 최고 점수 기록하기</a>}
      </section>
    </div>
  );
}

function PassportModal({ passport, signedIn, onClose }: { passport: Passport | null | undefined; signedIn: boolean; onClose: () => void }) {
  const investigator = passport?.investigator;
  const xpPercent = investigator
    ? Math.min(100, Math.round((investigator.level_xp / Math.max(1, investigator.next_level_xp)) * 100))
    : 0;
  const winnerLabel = (winner: string) => winner === "mafia" ? "마피아 팀" : winner === "trickster" ? "광대 단독" : winner === "citizen" ? "시민 팀" : "미정";
  const modeLabel = (mode: string) => mode === "solo" ? "혼자 수사" : "친구와 함께";
  return (
    <div className="passport-backdrop" role="dialog" aria-modal="true" aria-label="수사관 패스포트" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <section className="passport-modal">
        <button className="passport-close" type="button" onClick={onClose} aria-label="패스포트 닫기"><X size={19} /></button>
        <header className="passport-header">
          <div className="passport-header-icon"><Award size={24} /></div>
          <div><span>BLACK MIDNIGHT / INVESTIGATOR ID</span><h2>수사관 패스포트</h2><p>완주한 경기 점수(최대 250)에 승리 50, 장면 복원 67점 이상 20, 소셜 행동 10을 더해 판당 20~300 XP를 받습니다.</p></div>
        </header>
        {!signedIn ? (
          <div className="passport-gate"><LockKeyhole size={27} /><h3>기록을 봉인하려면 로그인하세요</h3><p>게스트의 전적은 이 기기에만 남습니다. 로그인한 경기부터 XP·배지·최고 점수와 결과 요약을 계정에 저장합니다.</p><a className="primary-button" href={signInHref(location.search ? undefined : "/?view=passport")}>로그인하고 패스포트 열기 <ChevronRight size={16} /></a></div>
        ) : !passport || !investigator ? (
          <div className="passport-loading"><Sparkles size={20} />{passport === null ? "기록 조회에 실패했습니다. 닫고 다시 열어 주세요." : "패스포트 기록을 불러오는 중…"}</div>
        ) : (
          <div className="passport-body">
            <section className="passport-hero">
              <div className="passport-rank-mark"><small>FIELD RANK</small><b>{String(investigator.level).padStart(2, "0")}</b><span>LV</span></div>
              <div className="passport-hero-copy"><span>수사관 {investigator.display_name}</span><h3>레벨 {investigator.level} · {investigator.current_streak > 0 ? `${investigator.current_streak}일 연속 출석 중` : "첫 사건을 기다리는 중"}</h3><p>다음 레벨까지 {Math.max(0, investigator.next_level_xp - investigator.level_xp)} XP</p><div className="passport-xp-bar"><i style={{ width: `${xpPercent}%` }} /></div><small>{investigator.level_xp} / {investigator.next_level_xp} XP</small></div>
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
            <p className="passport-footnote"><LockKeyhole size={13} />현재 패스포트는 순수 진행 기록입니다. 이후 추가될 외형·시즌·호스트 기능도 승패나 역할 능력에는 영향을 주지 않습니다.</p>
          </div>
        )}
      </section>
    </div>
  );
}

function PrivateLeadCard({ lead, canReveal, onReveal }: { lead: NonNullable<GameState["me"]["private_lead"]>; canReveal: boolean; onReveal: () => void }) {
  return <section className={`sealed-lead-card ${lead.revealed ? "revealed" : ""}`}><div className="lead-seal"><LockKeyhole size={18} /></div><span><small>미확인 개인 제보 · 1회 공개</small><b>{lead.title}</b><p>{lead.detail}</p><small>제보의 진위는 검증되지 않았습니다. 다른 기록과 대조하세요.</small></span>{lead.revealed ? <em><Check size={13} />공개됨</em> : <button disabled={!canReveal} onClick={onReveal}>{canReveal ? "제보 공개" : "첫 낮에 공개 가능"}</button>}</section>;
}

function MemorySealCard({ game, text, setText, onSubmit }: { game: GameState; text: string; setText: (value: string) => void; onSubmit: (event: FormEvent) => void }) {
  return <section className="memory-seal-card"><header><LockKeyhole size={17} /><span><small>MEMORY SEAL · ROUND {game.round}</small><b>첫 기억을 봉인하세요</b></span><em>{game.memory_reveals.length}개 공개</em></header><p>{game.me.memory_prompt}</p>{game.me.memory_seal ? <div className="memory-sealed-copy"><Check size={14} />{game.me.memory_seal.text}</div> : <form onSubmit={onSubmit}><input value={text} onChange={(event) => setText(event.target.value)} maxLength={160} placeholder="나중에 확인할 첫 인상을 기록하세요" /><button disabled={!game.me.can_seal_memory || text.trim().length < 5}><LockKeyhole size={14} />기억 봉인</button></form>}{game.memory_reveals.length > 0 && <div className="memory-reveal-list">{game.memory_reveals.map((seal) => <article key={seal.id}><small>{seal.owner} · DAY {seal.round}</small><span>{seal.text}</span></article>)}</div>}</section>;
}

function SceneReconstructionCard({ game, order, setOrder, onSubmit }: { game: GameState; order: string[]; setOrder: (value: string[]) => void; onSubmit: () => void }) {
  const toggle = (id: string) => setOrder(order.includes(id) ? order.filter((item) => item !== id) : [...order, id]);
  return <section className="scene-reconstruction-card"><header><Search size={17} /><span><small>CAUSAL TIMELINE · ROUND {game.round}</small><b>현장 타임라인 복원</b></span><em>{game.scene_progress.completed}/{game.scene_progress.total} 제출</em></header><p>시계 기록이 항상 진실은 아닙니다. 접근·기록 공백·습격·알리바이·봉인의 인과를 비교해 실제 행동이 이어지는 순서를 찾아보세요.</p><div className="scene-fragment-grid">{game.me.scene_fragments.map((fragment) => <button type="button" key={fragment.id} className={order.includes(fragment.id) ? "picked" : ""} onClick={() => toggle(fragment.id)}><small>{fragment.time}</small><b>{fragment.title}</b><span>{fragment.detail}</span>{order.includes(fragment.id) && <i>{order.indexOf(fragment.id) + 1}</i>}</button>)}</div><footer>{game.me.scene_result ? <span className="scene-result"><Check size={14} />내 재구성 {game.me.scene_result.score}점 · {game.me.scene_result.correct_pairs}/{game.me.scene_result.total} 시간 연결{game.me.scene_result.deduction && <small>{game.me.scene_result.deduction}</small>}</span> : <><span>{order.length}개 조각 선택</span><button type="button" disabled={!game.me.can_reconstruct || order.length < 2} onClick={onSubmit}><LockKeyhole size={14} />타임라인 제출</button></>}</footer></section>;
}

function EvidenceChainCard({ game, target, setTarget, clueId, setClueId, fragmentId, setFragmentId, stake, setStake, onSubmit }: {
  game: GameState;
  target: string | null;
  setTarget: (value: string | null) => void;
  clueId: string | null;
  setClueId: (value: string | null) => void;
  fragmentId: string | null;
  setFragmentId: (value: string | null) => void;
  stake: 1 | 2;
  setStake: (value: 1 | 2) => void;
  onSubmit: (event: FormEvent) => void;
}) {
  const candidates = game.players.filter((player) => player.alive && player.id !== game.me.id && player.role !== "spectator");
  // A clue is allowed to be a deliberate red herring. The server only
  // reveals whether the suspect–clue link was real after the case closes.
  const clues = game.clues.filter((clue) => !clue.event_id || game.me.scene_fragments.some((fragment) => fragment.event_id === clue.event_id));
  const sealed = game.me.theory && game.me.theory.round === game.round;
  const board = [...game.theory_board].reverse();
  const statusLabel: Record<NonNullable<GameState["theory_board"][number]["status"]>, string> = {
    confirmed: "완전 적중",
    partial: "부분 적중",
    broken: "연결 붕괴",
  };
  return (
    <section className="evidence-chain-card" aria-label="증거 연결 고리">
      <header>
        <Link2 size={17} />
        <span><small>CHAIN OF EVIDENCE · ROUND {game.round}</small><b>증거 연결 고리</b></span>
        <em>{game.me.theory_stakes} 인장 남음</em>
      </header>
      <p>용의자 하나, 공개 감식 단서 하나, 내가 가진 시간 조각 하나를 연결하세요. 1~2개의 증거 인장을 걸고, 단서가 미끼였는지는 사건 종료 때만 공개됩니다.</p>
      <div className="evidence-chain-note"><Sparkles size={13} />단서가 용의자를 직접 가리키지 않아도 선택할 수 있습니다. 세 연결을 모두 확신할 때만 인장 2개를 거세요.</div>
      {game.phase === "day" && game.me.can_theorize && !sealed && (
        <form className="evidence-chain-form" onSubmit={onSubmit}>
          <label><span>용의자</span><select value={target ?? ""} onChange={(event) => { setTarget(event.target.value || null); setClueId(null); }}><option value="">연결할 용의자 선택</option>{candidates.map((player) => <option key={player.id} value={player.id}>{player.n}</option>)}</select></label>
          <label><span>공개 단서</span><select value={clueId ?? ""} onChange={(event) => setClueId(event.target.value || null)} disabled={!target || clues.length === 0}><option value="">{!target ? "먼저 용의자를 선택" : clues.length ? "사건 파일의 단서 선택" : "아직 감식 단서 없음"}</option>{clues.map((clue) => <option key={clue.id} value={clue.id}>{clue.code} · {clue.title}</option>)}</select></label>
          <label><span>내 시간 조각</span><select value={fragmentId ?? ""} onChange={(event) => setFragmentId(event.target.value || null)}><option value="">내 기록 조각 선택</option>{game.me.scene_fragments.map((fragment) => <option key={fragment.id} value={fragment.id}>{fragment.time} · {fragment.title}</option>)}</select></label>
          <label className="evidence-stake"><span>걸 인장</span><select value={stake} onChange={(event) => setStake(Number(event.target.value) === 2 ? 2 : 1)}><option value={1}>1개 · 안전한 추리</option><option value={2} disabled={game.me.theory_stakes < 2}>2개 · 확신을 건다</option></select></label>
          <button type="submit" disabled={!target || !clues.some((clue) => clue.id === clueId) || !game.me.scene_fragments.some((fragment) => fragment.id === fragmentId)}><LockKeyhole size={14} />가설 봉인</button>
        </form>
      )}
      {game.phase === "day" && !game.me.can_theorize && !sealed && <div className="evidence-chain-locked"><LockKeyhole size={14} />이번 판의 인장을 모두 사용했거나 아직 연결할 감식 단서가 없습니다.</div>}
      {sealed && <div className="evidence-chain-locked"><Check size={14} />이번 낮의 가설을 봉인했습니다. 다른 용의자들의 연결을 비교해 보세요.</div>}
      {game.phase === "vote" && <div className="evidence-chain-locked"><Vote size={14} />투표 전 봉인된 가설입니다. 누구의 인과 고리가 가장 구체적인지 확인하세요.</div>}
      {game.phase === "gameover" && <div className="evidence-chain-locked resolved"><Sparkles size={14} />사건 파일이 닫혔습니다. 봉인된 연결의 진위가 공개됩니다.</div>}
      <div className="evidence-chain-board">
        {board.length === 0 ? <span className="evidence-chain-empty">아직 봉인된 증거 연결이 없습니다. 첫 번째 가설을 남겨 보세요.</span> : board.map((theory) => (
          <article key={theory.id} className={`evidence-chain-row ${theory.status ?? "sealed"}`}>
            <div className="evidence-chain-row-head"><span>DAY {theory.round} · {theory.owner} → {theory.target}</span><em>인장 {theory.stake}</em></div>
            <div className="evidence-chain-links"><b>{theory.clue_code} · {theory.clue_title}</b><Link2 size={13} /><b>{theory.fragment_time} · {theory.fragment_title}</b></div>
            {theory.status && <p><strong>{statusLabel[theory.status]} · {theory.matched_links}/{theory.total_links} 연결</strong>{theory.explanation}</p>}
          </article>
        ))}
      </div>
    </section>
  );
}

function OathCard({ game, target, setTarget, text, setText, onSubmit }: { game: GameState; target: string | null; setTarget: (value: string | null) => void; text: string; setText: (value: string) => void; onSubmit: (event: FormEvent) => void }) {
  const candidates = game.players.filter((player) => player.alive && player.id !== game.me.id && player.role !== "spectator");
  return <section className="oath-card"><header><ShieldCheck size={17} /><span><small>PUBLIC OATH · ROUND {game.round}</small><b>말을 맹세로 바꾸기</b></span><em>{game.oaths.length}개 봉인</em></header><p>투표 전에 누구를 지목할지 공개적으로 약속하세요. 실제 표와 비교되어 다음 판 점수에 반영됩니다.</p>{game.oaths.length > 0 && <div className="oath-feed">{game.oaths.slice(-3).map((oath) => <article key={oath.id}><b>{oath.owner}</b><span>→ {oath.target}</span><p>{oath.text}</p>{oath.kept !== null && <small>{oath.kept ? "약속을 지킴" : "약속을 어김"}</small>}</article>)}</div>}{game.me.can_oath ? <form onSubmit={onSubmit}><select value={target ?? ""} onChange={(event) => setTarget(event.target.value || null)}><option value="">지목할 용의자 선택</option>{candidates.map((player) => <option key={player.id} value={player.id}>{player.n}</option>)}</select><input value={text} onChange={(event) => setText(event.target.value)} maxLength={100} placeholder="예: 다음 투표에서 이 사람의 알리바이를 확인하겠습니다" /><button disabled={!target}><LockKeyhole size={14} />맹세 봉인</button></form> : <small className="oath-locked">이번 낮의 맹세는 이미 봉인되었거나 참여할 수 없습니다.</small>}</section>;
}

function ContractCard({ game, target, setTarget, text, setText, onSubmit, onResponse }: { game: GameState; target: string | null; setTarget: (value: string | null) => void; text: string; setText: (value: string) => void; onSubmit: (event: FormEvent) => void; onResponse: (contractId: string, accepted: boolean) => void }) {
  const candidates = game.players.filter((player) => player.alive && player.id !== game.me.id && player.role !== "spectator");
  const mine = game.contracts?.find((contract) => contract.owner_id === game.me.id && contract.round === game.round);
  const incoming = game.contracts?.find((contract) => contract.target_id === game.me.id && contract.round === game.round && contract.accepted === null);
  return <section className="contract-card"><header><LockKeyhole size={17} /><span><small>SECRET CONTRACT · ROUND {game.round}</small><b>둘만 아는 약속</b></span><em>{game.contracts?.filter((contract) => contract.round === game.round).length ?? 0}개</em></header><p>상대에게만 보이는 한 줄 제안입니다. 수락과 거절은 이번 사건의 관계 기록에 남습니다.</p>{incoming && <div className="contract-incoming"><b>{incoming.owner}님의 제안</b><span>{incoming.text}</span><div><button type="button" onClick={() => onResponse(incoming.id, true)}><Check size={13} />수락</button><button type="button" onClick={() => onResponse(incoming.id, false)}>거절</button></div></div>}{mine ? <div className="contract-sealed"><Check size={14} />{mine.target}님에게 계약이 전달되었습니다. 응답: {mine.accepted === null ? "대기 중" : mine.accepted ? "수락" : "거절"}</div> : !incoming && <form onSubmit={onSubmit}><select value={target ?? ""} onChange={(event) => setTarget(event.target.value || null)}><option value="">계약 상대 선택</option>{candidates.map((player) => <option key={player.id} value={player.id}>{player.n}</option>)}</select><input value={text} onChange={(event) => setText(event.target.value)} maxLength={100} placeholder="예: 이번 밤 서로를 지키고 아침에 기록을 비교하자" /><button disabled={!target || text.trim().length < 5}><LockKeyhole size={14} />계약 봉인</button></form>}</section>;
}

function AISocialPanel({ entries }: { entries: NonNullable<GameState["ai_social"]> }) {
  return <section className="ai-social-panel"><header><Bot size={16} /><span><b>AI 용의자 관계 기록</b><small>이전 발언과 감정이 다음 판단에 반영됩니다.</small></span></header><div>{entries.slice(0, 4).map((entry) => <article key={entry.player_id}><div className={`ai-emotion emotion-${entry.emotion}`}><i /></div><span><b>{entry.player}</b><small>{entry.persona} · 신뢰 {entry.trust > 0 ? "+" : ""}{entry.trust}</small><p>{entry.memory}</p></span></article>)}</div></section>;
}

function CaseReportPanel({ game }: { game: GameState }) {
  const grade = game.case_grade || "B";
  return <section className="case-report-panel"><header><Trophy size={18} /><span><b>CASE REPORT · {grade} GRADE</b><small>이번 판의 추리 연결과 사회적 흔적</small></span><strong>{grade}</strong></header>{game.best_persuader && <div className="report-persuader"><MessageCircle size={15} /><span><small>사건 기록 기여자</small><b>{game.best_persuader.player}</b><p>{game.best_persuader.copy}</p></span></div>}<div className="report-badges">{(game.case_badges ?? []).map((badge) => <article key={badge.id}><Award size={14} /><span><b>{badge.title}</b><small>{badge.copy}</small></span></article>)}</div><div className="report-highlights">{(game.final_highlights ?? []).map((highlight) => <p key={`${highlight.kind}-${highlight.title}`}><b>{highlight.title}</b><span>{highlight.copy}</span></p>)}</div></section>;
}

function DirectorBeatCard({ beats }: { beats: GameState["director_beats"] }) {
  const beat = beats.at(-1);
  if (!beat) return null;
  return <div className={`director-beat-card tone-${beat.tone}`}><div><Radio size={13} /><span><small>DIRECTOR BEAT · DAY {beat.round}</small><b>{beat.title}</b></span></div><p>{beat.copy}</p></div>;
}

function AfterlifePanel({ game, onPredict, ghostText, setGhostText, onEcho }: { game: GameState; onPredict: (target: string) => void; ghostText: string; setGhostText: (value: string) => void; onEcho: (event: FormEvent) => void }) {
  const prediction = game.players.find((player) => player.id === game.me.ghost_prediction);
  return <section className="afterlife-panel"><header><Eye size={17} /><span><small>AFTERLIFE INVESTIGATION</small><b>사후 수사실</b></span></header><p>당신의 목소리는 생존자에게 닿지 않습니다. 사건 기록을 보고 최종 마피아 한 명을 봉인하거나, 이름 없는 유령 메시지를 남기세요.</p><div>{game.players.filter((player) => player.alive && player.id !== game.me.id).map((player) => <button key={player.id} className={game.me.ghost_prediction === player.id ? "active" : ""} onClick={() => onPredict(player.id)} disabled={game.phase === "gameover"}><span className={`avatar-photo avatar-${Math.max(0, game.players.indexOf(player)) % 12}`} /><b>{player.n}</b>{game.me.ghost_prediction === player.id && <Check size={13} />}</button>)}</div>{prediction && <footer className={game.phase === "gameover" ? game.me.ghost_correct ? "correct" : "wrong" : ""}><LockKeyhole size={13} /><span>{game.phase === "gameover" ? game.me.ghost_correct ? `${prediction.n} — 범인 예측 적중` : `${prediction.n} — 예측 실패` : `${prediction.n}님을 최종 범인으로 봉인했습니다`}</span></footer>}{game.me.ghost_message && <div className="ghost-message-sealed"><Sparkles size={13} />{game.me.ghost_message}</div>}{game.me.can_ghost_message && <form className="ghost-echo-form" onSubmit={onEcho}><input value={ghostText} onChange={(event) => setGhostText(event.target.value)} maxLength={120} placeholder="이름 없이, 마지막으로 본 흔적을 남기세요" /><button disabled={ghostText.trim().length < 5}><MessageCircle size={14} />유령 메시지</button></form>}</section>;
}

function PlayerCard({ player, index, self, host, accused, selected, selectable, speaking, suspicion, pressureCount, pressureMarkedByMe, canPressure, mark, phase, onSelect, onPressure }: { player: PlayerState; index: number; self: boolean; host: boolean; accused: boolean; selected: boolean; selectable: boolean; speaking: boolean; suspicion: number; pressureCount: number; pressureMarkedByMe: boolean; canPressure: boolean; mark: -1 | 0 | 1; phase: GameState["phase"]; onSelect: () => void; onPressure: () => void }) {
  return (
    <article className={`player-card ${!player.alive ? "dead" : ""} ${accused ? "accused" : ""} ${selected ? "selected" : ""} ${selectable ? "selectable" : ""} ${speaking ? "speaking" : ""} ${pressureMarkedByMe ? "pressure-marked" : ""}`} onClick={selectable ? onSelect : undefined} aria-pressed={selectable ? selected : undefined} role={selectable ? "button" : undefined} tabIndex={selectable ? 0 : undefined} onKeyDown={(event) => { if (selectable && (event.key === "Enter" || event.key === " ")) { event.preventDefault(); onSelect(); } }}>
      <div className="portrait"><span>{String(index + 1).padStart(2, "0")}</span><b className={`avatar-photo avatar-${index % 12}`} aria-label={`${player.n}의 증거물 토큰`} />{player.connected && <i />}{mark !== 0 && <em className={`intel-mark ${mark === -1 ? "suspect" : "safe"}`}>{mark === -1 ? "의심" : "안전"}</em>}</div>
      {speaking && <div className="speaker-pulse"><i /><i /><i /><span>발언 차례</span></div>}
      <div className="player-info"><div><strong>{player.n}</strong>{self && <small>나</small>}{host && <small>방장</small>}{player.bot && <small>AI</small>}{player.bot && player.bot_persona && <small className="bot-persona-label">{player.bot_persona}</small>}{player.voice && <Mic className="voice-presence-icon" size={12} />}{player.mafia && <Skull size={13} />}{player.id && phase === "gameover" && player.role && <small>{ROLE_META[player.role].name}</small>}</div><span>{!player.bot && (player.connected ? "접속 · " : "연결 끊김 · ")}{!player.alive ? "사망" : phase === "lobby" ? host ? "시작 권한" : player.ready ? "준비 완료" : "대기 중" : suspicion > 60 ? "집중 수사 대상" : "생존"}</span></div>
      {phase !== "lobby" && player.alive && <div className="suspicion-meter" aria-label={`공개 반응 ${suspicion}점, 범인일 확률이 아닙니다`}><i style={{ width: `${suspicion}%` }} /><span>반응 {suspicion}점</span></div>}
      {(pressureCount > 0 || pressureMarkedByMe) && <div className="pressure-count"><Crosshair size={11} />{pressureMarkedByMe ? "내 긴급 지목" : `${pressureCount} 압박`}</div>}
      {canPressure && <button className="pressure-action" type="button" onClick={(event) => { event.stopPropagation(); onPressure(); }}><Crosshair size={12} />긴급 지목</button>}
      {player.votes > 0 && <div className="vote-count">{player.votes}표</div>}
      {accused && <div className="accused-mark"><Gavel size={12} />피고</div>}
      {selected && <div className="selected-mark"><Check size={14} /></div>}
    </article>
  );
}
