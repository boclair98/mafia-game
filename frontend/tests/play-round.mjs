/** Local-only end-to-end game. Start play-server.py and serve-export.mjs first. */
import assert from "node:assert/strict";
import { mkdir, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { chromium } from "@playwright/test";

const [mode, label = "local"] = process.argv.slice(2);
assert(["first", "solo", "4", "12"].includes(mode) && /^[a-zA-Z0-9-]+$/.test(label));
const count = Number(mode) || 1;
const recovery = count === 4 && process.argv.includes("--recovery");
const burst = count === 12 && process.argv.includes("--burst");
const capacity = mode === "first" ? 4 : mode === "solo" ? 8 : count;
const base = "http://127.0.0.1:3123";
const dir = path.join(tmpdir(), "midnight-play", label, mode);
await mkdir(dir, { recursive: true });
const browser = await chromium.launch({ args: ["--use-fake-device-for-media-stream", "--mute-audio"] });
const seats = [];
const report = { mode, browser: browser.version(), fcp: [], join: [], chat: [], vote: [], phases: [], errors: [] };
if (burst) report.bursts = [];
const clock = () => performance.now();
const elapsed = (start) => Math.round((clock() - start) * 10) / 10;
const until = async (ready, what, timeout = 20000) => {
  const stop = clock() + timeout;
  while (!ready()) {
    assert(clock() < stop, "Timed out waiting for " + what);
    await sleep(50);
  }
};

async function join(index, room) {
  const context = await browser.newContext({
    viewport: { width: 1440, height: 900 }, serviceWorkers: "block", reducedMotion: "reduce",
    deviceScaleFactor: count === 12 && index > 0 ? 0.5 : 1,
  });
  const page = await context.newPage();
  if (burst) await page.addInitScript(() => {
    // Observe the real game's sends. Never inject protocol commands.
    const send = WebSocket.prototype.send;
    WebSocket.prototype.send = function (data) {
      const message = JSON.parse(data);
      if (message.t === "vote" || message.t === "judge") {
        window.lastDecision = { t: message.t, phase: message.phase_id, at: performance.timeOrigin + performance.now() };
      }
      return send.call(this, data);
    };
  });
  if (recovery) await page.addInitScript(() => {
    window.mediaAttempts = 0;
    navigator.mediaDevices.getUserMedia = async () => {
      window.mediaAttempts++;
      throw new DOMException("Fixture", window.mediaAttempts === 1 ? "NotAllowedError" : "NotFoundError");
    };
    navigator.clipboard.writeText = async value => {
      if (window.lastCopy) throw new DOMException("Fixture", "NotAllowedError");
      window.lastCopy = value;
    };
  });
  page.setDefaultTimeout(count === 12 ? 30000 : 12000);
  const seat = { page, index };
  seats.push(seat);
  page.on("pageerror", (error) => report.errors.push(error.name));
  page.on("response", response => {
    const route = new URL(response.url()).pathname;
    if (response.status() === 401 && ["/api/me", "/api/passport"].includes(route)) return;
    if (response.status() >= 400) report.errors.push(response.status() + " " + route);
  });
  page.on("websocket", (socket) => {
    socket.on("framesent", ({ payload }) => {
      const command = JSON.parse(String(payload));
      if (["chat", "vote"].includes(command.t)) {
        seat.pending = { type: command.t, time: clock(), text: command.text, target: command.target };
      }
    });
    socket.on("framereceived", ({ payload }) => {
      const game = JSON.parse(String(payload));
      if (burst && game.t === "error") report.errors.push([index + 1, game.code || "rejected"]);
      if (game.t !== "state") return;
      if (seat.start) {
        report.join.push(elapsed(seat.start));
        seat.start = null;
      }
      const task = seat.pending;
      if (task && (task.type === "chat"
        ? game.chat.some(m => m.from_id === game.me.id && m.text === task.text)
        : task.target && game.me.vote_target === task.target)) {
        report[task.type].push(elapsed(task.time));
        seat.pending = null;
      }
      if (game.phase !== "gameover" && (game.players.some(p => p.role || (p.mafia && game.me.role !== "mafia"))
        || game.night_replay?.length)) report.errors.push("private state exposed");
      if (new Set(game.chat.map(m => m.id)).size !== game.chat.length) report.errors.push("duplicate chat id");
      seat.state = game;
    });
  });
  await page.goto(room ? base + "/?room=" + encodeURIComponent(room) : base);
  await page.waitForFunction(() => performance.getEntriesByName("first-contentful-paint").length > 0);
  report.fcp.push(await page.evaluate(() => performance.getEntriesByName("first-contentful-paint")[0].startTime));
  const nick = page.locator("#landing-nick");
  if (room) {
    await nick.or(page.getByRole("button", { name: /초대받은 사건에 합류/ })).first().waitFor();
    if (!await nick.isVisible()) await page.getByRole("button", { name: /초대받은 사건에 합류/ }).click();
  } else {
    const name = mode === "first" ? /첫 사건 시작/ : mode === "solo" ? /혼자 수사/ : /친구와 사건 시작|친구 방 만들기/;
    await page.getByRole("button", { name }).first().click();
  }
  await nick.fill("수사관" + String(index + 1).padStart(2, "0"));
  await page.locator(".terms-check input").check();
  seat.start = clock();
  await page.locator(".join-enter-button").click();
  await until(() => seat.state, "first server state");
  if (room) assert.equal(seat.state.room, room);
  await page.locator(".game-shell").waitFor();
  return seat;
}

async function save(seat, name) {
  await seat.page.screenshot({ path: path.join(dir, name + ".jpg"), quality: 82, animations: "disabled" });
}

async function recoveryChecks(host, guest) {
  const { page, state } = host;
  const copy = page.getByRole("button", { name: "초대 링크 복사" });
  await copy.click();
  const link = base + "/?room=" + state.room;
  assert.equal(await page.evaluate(() => window.lastCopy), link);
  await copy.click();
  assert.equal(await page.locator(".invite-fallback").inputValue(), link);
  await page.keyboard.press("Escape");
  report.clipboard = true;
  assert.equal(await page.evaluate(() => window.mediaAttempts), 0);
  for (const text of ["마이크 접근이 차단", "마이크를 사용할 수 없"]) {
    await page.getByRole("button", { name: "음성 참여", exact: true }).click();
    await page.getByText(text).first().waitFor();
  }
  await chat(host, "텍스트로 계속할게요");
  report.voiceFailure = true;
  const message = guest.page.locator(".chat-message").filter({ hasText: "텍스트로 계속할게요" });
  await message.getByRole("button", { name: /신고/ }).click();
  await guest.page.getByRole("button", { name: "신고 접수" }).click();
  await guest.page.getByText("신고가 접수").first().waitFor();
  await message.getByRole("button", { name: /차단/ }).click();
  await message.waitFor({ state: "hidden" });
  await guest.page.getByRole("button", { name: /차단 해제/ }).click();
  await message.waitFor();
  report.reportAndBlock = true;
}

async function reloadVote(seat) {
  const before = seat.state;
  seat.state = null;
  await seat.page.reload();
  await until(() => seat.state, "seat after reload");
  assert.equal(seat.state.phase_id, before.phase_id);
  assert.equal(seat.state.me.id, before.me.id);
  assert.equal(seat.state.me.role, before.me.role);
  assert.equal(seat.state.me.vote_target, before.me.vote_target);
  assert.equal(seat.state.deadline, before.deadline);
  assert.equal(seat.state.chat.filter(m => m.text === "현장 기록을 대조합니다 1").length, 1);
  report.voteRestored = true;
}

async function chat(seat, message) {
  const input = seat.page.locator("#table-chat-input");
  await input.fill(message);
  await input.dispatchEvent("compositionstart");
  await input.press("Enter");
  assert.equal(await input.inputValue(), message, "IME commit sent text");
  await input.dispatchEvent("compositionend");
  await input.press("Enter");
  await until(() => seat.state.chat.some(m => m.text === message), "chat confirmation");
}

async function choose(seat, target, field) {
  const { page } = seat;
  if (count === 12) await sleep((field === "vote_target" ? 2000 : 800) * seat.index);
  await page.locator(".player-card").filter({ hasText: target.n }).click();
  await page.locator(".action-bar .seal-button").click();
  await until(() => seat.state.me[field] === target.id, "confirmed selection " + field, 30000);
}

async function simultaneous(group, preferred) {
  const { phase, phase_id, round } = group[0].state;
  const voting = phase === "vote";
  const record = { phase, round, eligible: group.length };
  report.bursts.push(record);
  if (round === 1) assert.equal(group.length, voting ? 12 : 11);
  const buttons = await Promise.all(group.map(async seat => {
    const bar = seat.page.locator(".action-bar");
    const button = voting ? bar.locator(".seal-button") : bar.getByRole("button", { name: "처형" });
    if (voting) {
      const candidates = seat.state.players.filter(p => p.alive && p.id !== seat.state.me.id);
      const target = candidates.find(p => p.id === preferred) ?? candidates[0];
      seat.expectedVote = target.id;
      await seat.page.locator(".player-card").filter({ hasText: target.n }).click();
    }
    await button.click({ trial: true });
    return button;
  }));
  // All pages arm the UI button for a shared wall-clock instant. Playwright
  // event delivery on the Node process is a different, potentially busy clock.
  const scheduled = Date.now() + 3000;
  const dispatch = await Promise.all(buttons.map(button => button.evaluate(async (element, when) => {
    const now = () => performance.timeOrigin + performance.now();
    const lead = when - now();
    await new Promise(resolve => setTimeout(resolve, Math.max(lead, 0)));
    if (!element.isConnected || element.disabled) throw new Error("Action no longer available");
    element.click();
    return { ...window.lastDecision, lead };
  }, scheduled)));
  const sent = dispatch.filter(d => d.phase === phase_id && d.t === (voting ? "vote" : "judge"));
  record.sent = sent.length;
  record.armedMs = Math.round(Math.min(...dispatch.map(d => d.lead)));
  record.offsetsMs = sent.map(d => Math.round((d.at - scheduled) * 10) / 10);
  record.sendSpanMs = Math.round((Math.max(...sent.map(d => d.at)) - Math.min(...sent.map(d => d.at))) * 10) / 10;
  const confirmed = () => group.filter(s => s.state.phase_id === phase_id &&
    (voting ? s.state.me.vote_target === s.expectedVote : s.state.me.judgement === true)).length;
  try {
    assert.equal(record.sent, group.length);
    assert(record.armedMs > 0, "Some contexts missed the scheduling barrier");
    await until(() => confirmed() === group.length, phase + " acknowledgements", 32000);
  } finally {
    record.confirmed = confirmed();
    console.log("simultaneous", JSON.stringify(record));
  }
}

async function play() {
  const host = await join(0);
  if (count > 1) {
    for (let i = 1; i < count; i++) {
      const guest = await join(i, host.state.room);
      await guest.page.locator(".action-bar button").filter({ hasText: "준비하기" }).click();
      await until(() => host.state.players.find(p => p.id === guest.state.me.id)?.ready, "guest ready");
    }
    if (recovery) await recoveryChecks(host, seats[1]);
    await save(host, "lobby");
    await host.page.locator(".action-bar .start-game-button").click();
  }
  await until(() => seats.every(s => s.state.phase === "reveal"), "all seats in match");
  assert.equal(new Set(seats.map(s => s.state.me.id)).size, count);
  for (const seat of seats) {
    assert.equal(seat.state.players.length, capacity);
    assert.equal(seat.state.players.filter(p => p.bot).length, capacity - count);
    assert.notEqual(seat.state.me.role, "spectator");
  }
  console.log(mode, "started", count, "contexts", capacity - count, "AI");
  const deadline = clock() + 12 * 60 * 1000;
  while (clock() < deadline) {
    const { phase_id, phase, round, accused_id } = host.state;
    report.phases.push(round + "/" + phase);
    console.log(mode, round, phase);
    await until(() => seats.every(s => s.state.phase_id === phase_id), "phase sync", 10000);
    await sleep(400);
    // Phase notices dismiss automatically. Do not race transient controls.
    const live = seats.filter(s => s.state.me.alive);
    const mafia = live.find(s => s.state.me.role === "mafia");
    if (phase === "gameover") {
      for (const s of seats) {
        assert(s.state.winner && s.state.winner === host.state.winner);
        assert(s.state.players.every(p => p.role));
      }
      report.winner = host.state.winner;
      await save(host, "gameover");
      if (count > 1) {
        await host.page.locator(".action-bar button").filter({ hasText: /다시 하기|재경기|다시 시작/ }).first().click();
        await until(() => seats.every(s => s.state.phase === "lobby"), "rematch lobby");
        for (const s of seats) {
          assert.equal(s.state.players.length, count);
          assert(!s.state.me.intel.length && !s.state.me.private_lead && !s.state.night_replay.length);
        }
        report.rematch = true;
        const outgoing = host.state.me.id;
        const exitAt = clock();
        if (count === 12) {
          await host.page.getByRole("button", { name: "방을 나가고 홈으로" }).click();
          await host.page.getByRole("button", { name: /친구 방 만들기/ }).first().waitFor();
        } else {
          await host.page.close();
        }
        // An unclean browser exit may first be detected by the two heartbeat
        // intervals. Record the delay even if election eventually succeeds.
        try {
          await until(() => seats.slice(1).every(s => s.state.host === seats[1].state.me.id),
            "host succession", count === 12 ? 20000 : 50000);
        } finally {
          report.exitViews = seats.slice(1).map(s => ({
            outgoingConnected: !!s.state.players.find(p => p.id === outgoing)?.connected,
            electedSeat: seats.findIndex(other => other.state.me.id === s.state.host) + 1,
          }));
        }
        report.successionMs = elapsed(exitAt);
        await seats[1].page.locator(".action-bar .start-game-button").waitFor();
        report.succession = true;
      }
      if (count > 1) assert(report.chat.length > 0 && report.vote.length > 0);
      assert.deepEqual(report.errors, []);
      return;
    }
    if (phase === "night" && !burst) {
      await Promise.all(live.map(async s => {
        const { me, players } = s.state;
        if (!["doctor", "mafia", "detective", "bodyguard"].includes(me.role)) return;
        const protectedSeat = count === 4 && live.find(s => s.state.me.role === "doctor")?.state.me.id;
        const target = (["doctor", "mafia"].includes(me.role) && players.find(p => p.id === protectedSeat))
          || players.find(p => p.alive && p.id !== me.id && !p.mafia);
        if (target) await choose(s, target, "action_target");
      }));
    }
    if (phase === "day" && live.length) {
      const message = "현장 기록을 대조합니다 " + round;
      await chat(live[0], message);
      await until(() => live.every(s => s.state.chat.some(m => m.text === message)), "broadcast to survivors");
    }
    if (phase === "vote" && burst) {
      await simultaneous(live, mafia?.state.me.id);
    } else if (phase === "vote") {
      await Promise.all(live.map(async s => {
        const { me, players } = s.state;
        // Coordinate human test seats to exercise the trial, not AI reasoning.
        const preferred = count > 1 && mafia?.state.me.id;
        const candidates = players.filter(p => p.alive && p.id !== me.id);
        await choose(s, candidates.find(p => p.id === preferred) ?? candidates[0], "vote_target");
      }));
      if (recovery && round === 1) await reloadVote(live[1]);
    }
    if (phase === "defense") {
      if (burst) {
        for (const s of seats) {
          const ballot = new Map(s.state.ballot_feed.map(b => [b.voter_id, b.target_id]));
          assert.equal(s.state.ballot_feed.length, live.length);
          assert.equal(ballot.size, live.length);
          assert(live.every(p => ballot.get(p.state.me.id) === p.expectedVote));
          assert.equal(s.state.accused_id, mafia?.state.me.id);
        }
        report.bursts.at(-1).publicVotes = live.length;
      }
      const accused = live.find(s => s.state.me.id === accused_id);
      if (accused) await chat(accused, "투표 전에 제 동선을 확인해 주세요 " + round);
    }
    if (phase === "verdict" && burst) {
      const jurors = live.filter(s => s.state.me.id !== accused_id);
      await simultaneous(jurors);
      await until(() => seats.every(s =>
        s.state.judgement_counts.execute === jurors.length && s.state.judgement_counts.spare === 0
      ), "all clients agree on verdict");
      report.bursts.at(-1).executionVotes = jurors.length;
    } else if (phase === "verdict") {
      await Promise.all(live.filter(s => s.state.me.id !== accused_id).map(async s => {
        if (count === 12) await sleep(1500 * s.index);
        await s.page.locator(".action-bar button").filter({ hasText: "처형" }).first().click();
        await until(() => s.state.me.judgement === true, "confirmed verdict", 30000);
      }));
    }
    if (round === 1) await save(host, phase);
    await until(() => host.state.phase_id !== phase_id, "advance " + phase, count === 12 ? 85000 : 30000);
  }
  throw new Error("Game exceeded test clock limit");
}

try {
  await play();
  report.complete = true;
} catch (error) {
  report.complete = false;
  if (seats.length) await save(seats.at(-1), "failure").catch(() => {});
  throw error;
} finally {
  console.log(JSON.stringify(report));
  await writeFile(path.join(dir, "report.json"), JSON.stringify(report, null, 2));
  await browser.close();
}
