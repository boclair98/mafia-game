import { expect, test } from "@playwright/test";

test("invite priority, draft separation, Korean composition and history", async ({ page }) => {
  await page.setViewportSize({ width: 1363, height: 936 });
  await page.goto("/?mode=first&room=%20ABC-123%20");
  const nick = page.locator("#landing-nick");
  const code = page.locator("#entry-code");
  const start = page.locator(".join-enter-button");
  await expect(code).toHaveValue("abc-123");
  await expect(start).toHaveText("코드로 참가");
  await expect(page.locator(".entry-layer").evaluate(e => e.scrollHeight <= e.clientHeight)).resolves.toBe(true);
  const close = page.getByRole("button", { name: "입장 패널 닫기" });
  const status = await page.locator(".entry-panel header span").boundingBox();
  expect((await close.boundingBox())!.x).toBeGreaterThan(status!.x + status!.width);
  await nick.fill("   ");
  await expect(page.locator("label[for=landing-nick]")).toContainText("0/16");
  await expect(start).toBeDisabled();
  await nick.fill("가".repeat(17));
  await expect(page.locator("#nick-error")).toContainText("16자");
  await nick.fill("가".repeat(16));
  await page.locator(".terms-check input").check();
  await nick.dispatchEvent("compositionstart");
  await nick.press("Enter");
  await expect(start).toBeDisabled();
  await nick.dispatchEvent("compositionend");
  await expect(start).toBeEnabled();
  await code.fill("test co-de");
  await expect(start).toBeDisabled();
  await code.fill("x".repeat(33));
  await expect(start).toBeDisabled();
  await code.fill("https://black-midnight.coders.kr/?room=%20INVITE-9%20");
  await code.blur();
  await expect(code).toHaveValue("invite-9");
  await page.getByRole("button", {name:"이용약관", exact:true}).click();
  await expect(page.getByRole("dialog")).toHaveCount(1);
  await page.goBack();
  await expect(code).toHaveValue("invite-9");
  await expect(page.getByRole("button", {name:"이용약관", exact:true})).toBeFocused();
  await close.click();
  const menu = page.locator(".case-paths");
  await menu.getByText("친구 방 만들기").click();
  await code.fill("host-2");
  await page.goBack();
  await expect(code).toBeHidden();
  await menu.getByText("혼자 수사").click();
  await expect(code).toBeHidden();
  await page.locator("summary").click();
  await expect(code).toHaveValue(/^solo-/);
  await close.click();
  await menu.getByText("친구 방 만들기").click();
  await expect(code).toHaveValue("host-2");
  await page.getByLabel("새 방 코드 만들기").click();
  await expect(code).not.toHaveValue("host-2");
  await close.click();
  await menu.getByText("코드로 참가").click();
  await expect(nick).toHaveValue("가".repeat(16));
  await expect(code).toHaveValue("invite-9");
});

test("slow status, unavailable, retry, zero and compact keyboard viewport", async ({page}) => {
  let requests = 0;
  let release!: () => void;
  const gate = new Promise<void>(resolve => { release = resolve; });
  await page.route("**/api/status", async r => {
    requests++;
    if (requests === 1) { await gate; await r.fulfill({status:503}); }
    else await r.fulfill({json:{status:"online",players:0,active_matches:0,rooms:0}});
  });
  await page.setViewportSize({width:360,height:800});
  await page.goto("/?room=party-delay");
  const status = page.locator(".entry-panel header");
  await expect(status).toContainText("연결 확인 중");
  await page.locator("#landing-nick").fill("한글 검사");
  await page.setViewportSize({width:360,height:390});
  await page.evaluate(() => window.dispatchEvent(new Event("online")));
  await page.waitForTimeout(500);
  expect(requests).toBe(1);
  release();
  await expect(status).toContainText("조회 실패");
  await page.getByRole("button",{name:"다시 확인"}).click();
  await expect(status).toContainText("온라인 · 0명 접속");
  await expect(page.locator("#landing-nick")).toHaveValue("한글 검사");
  await expect(page.locator("body")).not.toContainText("서버를 깨우는");
  await page.locator(".terms-check input").check();
  const submit = page.locator(".join-enter-button");
  await submit.scrollIntoViewIfNeeded();
  await expect(submit).toBeInViewport({ratio:1});
  expect(await page.locator(".entry-layer").evaluate(e => e.scrollWidth - e.clientWidth)).toBe(0);
});

test("duplicate nickname returned inline, retry without losing the invite", async ({page, browser}) => {
  await page.goto("/");
  await page.locator(".case-paths").getByText("친구 방 만들기").click();
  await page.locator("#landing-nick").fill("Host");
  await page.locator(".terms-check input").check();
  await page.locator(".join-enter-button").click();
  await expect(page.locator(".game-shell")).toBeVisible();
  const guest = await browser.newPage({serviceWorkers:"block"});
  try {
    await guest.goto(page.url());
    await guest.locator("#landing-nick").fill("host");
    await guest.locator(".terms-check input").check();
    await guest.locator(".join-enter-button").click();
    await expect(guest.locator("#nick-error")).toContainText("이미 사용 중");
    await expect(guest.locator("#entry-code")).toHaveValue(new URL(page.url()).searchParams.get("room")!);
    await guest.locator("#landing-nick").fill("Guest");
    await guest.locator(".join-enter-button").click();
    await expect(guest.locator(".game-shell")).toBeVisible();
  } finally { await guest.close(); }
});

test("ranking return path, error, empty and long entries remain readable on short screens", async ({page}) => {
  let state: "error" | "empty" | "rows" = "error";
  await page.route("**/api/me", route => route.fulfill({status: 401, json: {}}));
  await page.route("**/api/leaderboard", route => route.fulfill({
    status: state === "error" ? 503 : 200,
    json: state === "rows" ? Array.from({length: 10}, (_, i) => ({
      name: "가".repeat(15) + i, best_score: 250 - i, updated_at: "2026-12-01T00:00:00Z",
    })) : [],
  }));
  await page.setViewportSize({width: 390, height: 844});
  await page.goto("/?view=ranking");
  const dialog = page.getByRole("dialog", {name: "명예의 전당"});
  await expect(dialog.getByRole("alert")).toContainText("불러오지 못했습니다");
  const login = dialog.getByRole("link");
  const target = new URL((await login.getAttribute("href"))!).searchParams.get("return_to");
  expect(target).toEqual(page.url());
  state = "empty";
  await page.goto(target!);
  await expect(dialog).toContainText("아직 기록된 요원이 없습니다");
  state = "rows";
  await page.reload();
  await expect(dialog.getByText("241 PTS")).toBeAttached();
  for (const size of [{width:390, height:844}, {width:707, height:400}]) {
    await page.setViewportSize(size);
    await login.scrollIntoViewIfNeeded();
    await expect(login).toBeInViewport({ratio: 0.99});
    expect(await dialog.locator(".ranking-modal").evaluate(el => el.scrollWidth - el.clientWidth)).toBe(0);
  }
});

test("opening a new records view supersedes an old login target, without mixing guest and member stats", async ({ page }) => {
  let member = false;
  let available = false;
  await page.route("**/api/me", route => route.fulfill(member ?
    {json:{coders_id:"test", display_name:"새 수사관"}} : {status:401, json:{}}));
  await page.route("**/api/leaderboard", route => route.fulfill({json:[]}));
  await page.route("**/api/passport", route => route.fulfill(available ? {json:{
    investigator:{display_name:"새 수사관",level:100,xp:260000,level_xp:0,next_level_xp:0,
      cases_played:500,cases_won:100,current_streak:0,best_streak:5,best_score:160},
    daily_missions:[],badges:[],recent_cases:[],
  }} : {status:503,json:{}}));
  await page.addInitScript(() => {
    localStorage.setItem("black-midnight:stats", JSON.stringify({games:7,wins:3}));
    localStorage.setItem("black-midnight:guest-results-v1", JSON.stringify([{id:"old",won:true}]));
  });
  await page.setViewportSize({width:360,height:800});
  await page.goto("/?view=ranking&utm_source=guest");
  await page.getByRole("button",{name:"랭킹 닫기"}).click();
  await page.getByRole("button",{name:/패스포트/}).first().click();
  const passport = page.getByRole("dialog",{name:"수사관 패스포트"});
  await expect(passport.locator(".guest-results b")).toHaveText(["1판","1판"]);
  const loginTarget = new URL((await passport.getByRole("link").getAttribute("href"))!).searchParams.get("return_to");
  expect(loginTarget).toBe(new URL("/?view=passport", page.url()).href);
  await page.keyboard.press("Escape");
  await page.goto("/?view=passport");
  await page.getByRole("button",{name:"패스포트 닫기"}).click();
  await page.getByRole("button",{name:/랭킹|명예의 전당/}).first().click();
  const ranking = page.getByRole("dialog",{name:"명예의 전당"});
  const rankingTarget = new URL((await ranking.getByRole("link").getAttribute("href"))!).searchParams.get("return_to");
  expect(rankingTarget).toBe(new URL("/?view=ranking",page.url()).href);
  member = true;
  await page.goto(loginTarget!);
  await expect(passport.getByRole("alert")).toContainText("조회에 실패");
  available = true;
  await passport.getByRole("button",{name:"다시 조회"}).click();
  await expect(passport).toContainText("최고 레벨 달성");
  await expect(passport).toContainText("누적 260000 XP");
  await expect(passport).not.toContainText("다음 레벨");
  await expect(passport).not.toContainText("게스트 기록");
  await expect(passport.locator(".passport-empty")).toBeVisible();
});
