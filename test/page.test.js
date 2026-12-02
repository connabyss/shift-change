// The game in a real (headless) browser: start, point at a word, change it, walk, ask for a hint, mute.
// Needs Playwright with Chromium. Without it these tests are skipped, and say so.
import { test } from "node:test";
import assert from "node:assert/strict";
import { createServer } from "node:http";
import { readFile } from "node:fs/promises";
import { join, extname, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";

let chromium = null;
try { chromium = createRequire(import.meta.url)("playwright").chromium; } catch { /* not installed */ }
const skip = chromium ? false : "Playwright isn't installed";
const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

function serve() {
  return new Promise((ok) => {
    const s = createServer(async (req, res) => {
      const p = new URL(req.url, "http://x").pathname;
      try {
        const body = await readFile(join(ROOT, p === "/" ? "index.html" : p));
        const type = { ".js": "text/javascript", ".glb": "model/gltf-binary", ".jpg": "image/jpeg", ".md": "text/plain" }[extname(p)] || "text/html";
        res.writeHead(200, { "content-type": type }).end(body);
      } catch { res.writeHead(404).end(); }
    }).listen(0, "127.0.0.1", () => ok(s));
  });
}

test("dollhouse: point at a word to preview it, click it to change the house, walk, hint, mute", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    // canvas pixels -> page pixels (the canvas is drawn at 960x600 and scaled to fit)
    const at = async (x, y) => page.evaluate(([x, y]) => { const r = document.getElementById("game").getBoundingClientRect(); return [r.left + x * r.width / 960, r.top + y * r.height / 600]; }, [x, y]);
    const S = () => page.evaluate(() => { const s = window.__dh.st(); return { scene: s.scene, moves: s.moves, me: s.player.id, walking: !!s.player.way, preview: !!s.preview, hint: s.hint && s.hint.text, anim: !!s.anim }; });

    await page.keyboard.press("Enter");
    assert.equal((await S()).scene, "play");
    await page.waitForTimeout(100);
    // point at the first yellow word: the house shows what it would do
    const wr = await page.evaluate(() => window.__dh.st().wordRects[0]);
    await page.mouse.move(...(await at(wr.x + wr.w / 2, wr.y + wr.h / 2)));
    await page.waitForTimeout(100);
    assert.equal((await S()).preview, true, "pointing at a word previews it");
    // click it: one move, and the house slides
    await page.mouse.click(...(await at(wr.x + wr.w / 2, wr.y + wr.h / 2)));
    let s = await S();
    assert.equal(s.moves, 1); assert.equal(s.anim, true);
    await page.waitForTimeout(900);
    // click another room you can reach: you walk there
    const target = await page.evaluate(() => { const D = window.__dh, st = D.st(); const R = [...D.reach(st.g, st.player.id)].filter((id) => id !== st.player.id); if (!R.length) return null; const p = D.find(st.g, R[0]); return { id: R[0], x: 44 + p.x * 150 + 75, y: 74 + p.y * 146 + 73 }; });
    if (target) {
      await page.mouse.click(...(await at(target.x, target.y)));
      assert.equal((await S()).walking, true, "walking");
      await page.waitForFunction(() => !window.__dh.st().player.way, null, { timeout: 8000 });
      const me = await page.evaluate(() => window.__dh.st().player.id);
      assert.ok(me === target.id || (await page.evaluate(() => window.__dh.st().scene)) !== "play", "arrived (unless it caught you on the way)");
    }
    // stuck: after 20 s the hint shows; clicking it names a room and a word
    await page.evaluate(() => { const st = window.__dh.st(); if (st.scene === "caught") st.caughtT = 99; });
    await page.waitForTimeout(100);
    await page.evaluate(() => { window.__dh.st().floorT = 25; });
    await page.mouse.move(...(await at(5, 5)));
    await page.waitForTimeout(100);
    const hr = await page.evaluate(() => window.__dh.st().hintRect);
    assert.ok(hr, "house.hint() appears");
    await page.mouse.click(...(await at(hr.x + 20, hr.y + 13)));
    assert.match((await S()).hint, /^Hint: /);
    // M mutes and unmutes
    const muted = () => page.evaluate(() => window.__dh.muted());
    const m0 = await muted(); await page.keyboard.press("m"); assert.equal(await muted(), !m0); await page.keyboard.press("m"); assert.equal(await muted(), m0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("all three floors start, each new word appears in your first room, and the end scene runs", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__dh);
    for (const [floor, kind] of [[2, "swap"], [3, "flip"]]) {
      await page.evaluate((f) => { window.__dh.newGame(f === 3 ? null : 99, f); window.__dh.begin(); }, floor);
      await page.waitForTimeout(150);
      const kinds = await page.evaluate(() => { const D = window.__dh, st = D.st(); return D.byId(st.g, st.player.id).lines.map((l) => l.kind); });
      assert.ok(kinds.includes(kind), `floor ${floor}: ${kind} in your first room`);
    }
    // the flip, played out: the house turns over in the browser without errors
    await page.evaluate(() => { const D = window.__dh, st = D.st(); D.edit(D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "flip"), 1); });
    assert.equal(await page.evaluate(() => window.__dh.st().flipped), true);
    await page.waitForTimeout(1500);
    await page.evaluate(() => { const st = window.__dh.st(); st.scene = "end"; st.endT = 0; });
    await page.waitForTimeout(400);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("the story: walking into the page's room picks it up, and with all three pages you can change the last word", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    await page.evaluate(() => window.__dh.begin());
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate(() => window.__dh.st().voice), "the house says something as the floor starts");
    // stand in the page's room: it's picked up
    await page.evaluate(() => { const st = window.__dh.st(); st.player.id = st.page.id; });
    await page.waitForTimeout(150);
    assert.deepEqual(await page.evaluate(() => [window.__dh.st().page.got, window.__dh.st().pages]), [true, 1]);
    // the end with all three pages: click "nobody"
    await page.evaluate(() => { const st = window.__dh.st(); st.pages = 3; st.scene = "end"; st.endT = 5; });
    await page.waitForTimeout(150);
    const r = await page.evaluate(() => window.__dh.choiceRects().find((c) => c.word === "nobody"));
    assert.ok(r, "nobody is a word you can click");
    const box = await page.evaluate(() => { const b = document.getElementById("game").getBoundingClientRect(); return [b.left, b.top, b.width / 960, b.height / 600]; });
    await page.mouse.click(box[0] + (r.x + r.w / 2) * box[2], box[1] + (r.y + r.h / 2) * box[3]);
    assert.equal(await page.evaluate(() => window.__dh.st().ending), "free");
    await page.waitForTimeout(400);
    // with fewer pages there's nothing to click, and the house keeps it
    await page.evaluate(() => { window.__dh.newGame(5, 1); const st = window.__dh.st(); st.pages = 2; st.scene = "end"; st.endT = 7.9; });
    await page.waitForTimeout(300);
    assert.equal(await page.evaluate(() => window.__dh.choiceRects().length), 0);
    assert.equal(await page.evaluate(() => window.__dh.st().ending), "keep");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("the house plays back after your move, and the last lock starts the finale: the tab and the file rename themselves", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__dh);
    await page.evaluate(() => { window.__dh.newGame(99, 2); window.__dh.begin(); });
    await page.waitForTimeout(200);
    await page.evaluate(() => { const D = window.__dh, st = D.st(), r = D.byId(st.g, st.player.id); D.edit(r.lines.findIndex((l) => l.kind === "row" || l.kind === "swap"), 1); });
    // it writes its move in red first, then makes it
    await page.waitForFunction(() => { const h = window.__dh.st().houseNext; return h && h.move; }, null, { timeout: 4000 });
    const code = await page.evaluate(() => window.__dh.st().houseNext.code);
    assert.match(code, /\.(row|column)\.shift\(|\.swap\(|\.door\./);
    await page.waitForFunction(() => window.__dh.st().total.house >= 1, null, { timeout: 4000 });
    // floor 3: unlocking starts the finale
    await page.evaluate(() => { window.__dh.newGame(null, 3); window.__dh.begin(); const st = window.__dh.st(); st.player.id = st.h.lockIds[0]; });
    await page.waitForTimeout(100);
    await page.evaluate(() => { const D = window.__dh, st = D.st(), r = D.byId(st.g, st.player.id); D.edit(r.lines.findIndex((l) => l.kind === "lock"), 1); st.player.id = st.g[2][0].id; }); // open the lock, then have the front door in reach
    await page.waitForFunction(() => !!window.__dh.st().finale, null, { timeout: 4000 });
    assert.ok(await page.evaluate(() => !!window.__dh.st().finale));
    assert.equal(await page.title(), "you.trapped = true");
    await page.evaluate(() => { window.__dh.st().tear.t = 99; }); // past the screen break (its own test is below)
    // the house slides a row by itself, and there's always a way to the door
    await page.waitForFunction(() => window.__dh.st().finale.n >= 1, null, { timeout: 15000 });
    await page.waitForFunction(() => { const st = window.__dh.st(); return !st.anim && st.finalePath && st.finalePath.length; }, null, { timeout: 6000 });
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// CH: "A LOT going on" from floor 1. Floor 1 is just you and the house: the shadow sleeps through it, and the only
// words during play are the house's own moves (pages are read between floors).
test("floor 1 is calm: the shadow never wakes, and finding a page doesn't put text in the panel", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    await page.evaluate(() => window.__dh.begin());
    await page.evaluate(() => { const D = window.__dh, st = D.st(), r = D.byId(st.g, st.player.id); D.edit(r.lines.findIndex((l) => l.kind === "row"), 1); st.sinceStart = 60; });
    await page.waitForTimeout(1500);
    assert.equal(await page.evaluate(() => window.__dh.st().shadow.mode), "sleep");
    await page.evaluate(() => { const st = window.__dh.st(); st.player.id = st.page.id; });
    await page.waitForTimeout(200);
    const st = await page.evaluate(() => { const s = window.__dh.st(); return { got: s.page.got, voice: s.voice && s.voice.text }; });
    assert.equal(st.got, true);
    assert.notEqual(st.voice, "That's your handwriting.");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// The screen break: the last lock opens and the house tears out of its window onto a desktop. While it's out, the
// chase waits; a click skips to the slam; then it says "Then run." and the chase starts.
test("the finale's screen break: the house tears out, the chase waits for it, a click skips it, Shift x5 gets its own box", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/`);
    await page.waitForFunction(() => window.__dh);
    await page.evaluate(() => { window.__dh.newGame(null, 3); window.__dh.begin(); const st = window.__dh.st(); st.player.id = st.h.lockIds[0]; });
    await page.waitForTimeout(100);
    await page.evaluate(() => { const D = window.__dh, st = D.st(), r = D.byId(st.g, st.player.id); D.edit(r.lines.findIndex((l) => l.kind === "lock"), 1); st.player.id = st.g[2][0].id; }); // open the lock, then have the front door in reach
    await page.waitForFunction(() => !!window.__dh.st().finale, null, { timeout: 4000 });
    const S = () => page.evaluate(() => { const s = window.__dh.st(); return { tear: s.tear && s.tear.t, ft: s.finale.t, sh: s.shadow.id + ":" + s.shadow.fx, voice: s.voice && s.voice.text }; });
    let s = await S();
    assert.ok(s.tear !== null && s.tear < 1, "the screen break starts with the finale");
    assert.equal(s.voice, "Did you think I only lived in there?");
    await page.waitForFunction(() => window.__dh.st().tear.t > 3, null, { timeout: 8000 }); // CH 11-20: the break runs slower now, so it can be watched
    const s2 = await S();
    assert.equal(s2.ft, 0, "the chase waits while the house is out of its window");
    assert.equal(s2.sh, s.sh, "and the shadow waits too");
    assert.equal(await page.title(), "you.js (Not Responding)");
    // a click skips to the slam, and then the chase starts
    const box = await page.evaluate(() => { const b = document.getElementById("game").getBoundingClientRect(); return [b.left + b.width / 2, b.top + b.height / 2]; });
    await page.mouse.click(...box);
    assert.ok((await S()).tear >= 5, "a click skips ahead");
    await page.waitForFunction(() => !window.__dh.st().tear, null, { timeout: 4000 });
    assert.equal((await S()).voice, "Then run.");
    assert.equal(await page.title(), "you.trapped = true");
    await page.waitForFunction(() => window.__dh.st().finale.t > 0, null, { timeout: 4000 }); // the chase is on
    // Shift five times: the house's Sticky Keys box; a click closes it
    for (let i = 0; i < 5; i++) await page.keyboard.press("Shift");
    assert.ok(await page.evaluate(() => !!window.__dh.sticky()), "Sticky Keys box");
    await page.mouse.click(...box);
    assert.equal(await page.evaluate(() => window.__dh.sticky()), null);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

async function open(path = "/") {
  const server = await serve(), browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 960, height: 600 } });
  const page = await context.newPage(), errors = [], logs = [];
  page.on("pageerror", (e) => errors.push(String(e)));
  page.on("console", (m) => logs.push(m.text()));
  await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
  const url = `http://127.0.0.1:${server.address().port}`;
  await page.goto(url + path); await page.waitForFunction(() => window.__dh);
  const at = async (x, y) => page.evaluate(([x, y]) => { const r = document.getElementById("game").getBoundingClientRect(); return [r.left + x * r.width / 960, r.top + y * r.height / 600]; }, [x, y]);
  const close = async () => { await browser.close(); server.close(); };
  return { page, errors, logs, at, close, url };
}

test("the jokes: Ctrl+Z undoes the moon, then gravity, then your undo; hints 5 and 7; the shadow's note; the console", { skip }, async () => {
  const { page, errors, logs, close } = await open("/?seed=4242");
  try {
    assert.ok(logs.some((l) => l.includes("I can see you reading this.")), "a line for whoever opens the console");
    await page.evaluate(() => window.__dh.begin()); await page.waitForTimeout(100);
    const voice = () => page.evaluate(() => window.__dh.st().voice && window.__dh.st().voice.text);
    const U = () => page.evaluate(() => window.__dh.undone());
    await page.keyboard.press("Control+z"); assert.equal(await U(), 1); assert.equal(await voice(), "Undo: the moon.");
    await page.keyboard.press("Control+z"); assert.equal(await U(), 1, "a quick second press waits: each step holds long enough to see");
    await page.waitForTimeout(2300);
    await page.keyboard.press("Meta+z"); assert.equal(await U(), 2); assert.equal(await voice(), "Undo: gravity. Hold on.");
    await page.waitForTimeout(1500);
    const g = await page.evaluate(() => ({ lift: window.__dh.lift(), junk: window.__dh.junk() }));
    assert.ok(g.lift > 6, `the house floats off the ground (lift ${g.lift})`); assert.ok(g.junk > 0, "loose things drift up");
    await page.waitForTimeout(900);
    await page.keyboard.press("Control+z"); assert.equal(await U(), 0); assert.equal(await voice(), "I undid your undo. You're welcome.");
    assert.ok(await page.evaluate(() => window.__dh.st().shake > 0), "and it lands with a thump");
    await page.waitForTimeout(400); assert.ok(await page.evaluate(() => window.__dh.lift()) < 1, "back on the ground");
    // hints: the fifth says leave, the seventh draws a door, the rest are real
    const hints = await page.evaluate(() => { const out = []; for (let i = 0; i < 8; i++) { window.__dh.hint(); out.push(window.__dh.st().hint.text); } return { out, crayon: !!window.__dh.st().crayon }; });
    assert.match(hints.out[4], /^Hint: leave\. \.\.\.Fine\. (tick|walk|the way|a red|even)/, "the joke, then the real hint");
    assert.match(hints.out[6], /^Hint: I'm out of hints\. Here's a drawing of a door\. \.\.\.Fine\. (tick|walk|the way|a red|even)/);
    assert.match(hints.out[5], /^Hint: (tick|walk|the way|a red|even)/);
    assert.ok(hints.crayon, "the crayon door is drawn");
    // shut the shadow in: it slides a note under the wall, once
    await page.evaluate(() => { const D = window.__dh, st = D.st(); D.newGame(99, 2); D.begin(); });
    await page.waitForTimeout(100);
    const note = await page.evaluate(() => { const st = window.__dh.st(); window.__dh.trapped(true); const a = !!st.note; st.note = null; window.__dh.trapped(true); return [a, !!st.note]; });
    assert.deepEqual(note, [true, false]);
    await page.waitForTimeout(200);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("after the ending: the credits (the shadow edits its line), then the desktop: notes.txt, the Bin, house.js plays again", { skip }, async () => {
  const { page, errors, at, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { const st = window.__dh.st(); st.found = [1, 3]; st.pages = 2; st.scene = "end"; st.endT = 9; window.__dh.choose("keep"); st.endT2 = 20; });
    await page.waitForTimeout(100);
    await page.mouse.click(...(await at(480, 300)));
    assert.equal(await page.evaluate(() => window.__dh.st().scene), "credits");
    await page.evaluate(() => { window.__dh.st().credT = 12; }); await page.waitForTimeout(100); // (a click waits for the reveal to finish)
    await page.mouse.click(...(await at(480, 300)));
    assert.equal(await page.evaluate(() => window.__dh.st().scene), "desk");
    assert.equal(await page.title(), "Desktop");
    const icon = async (name) => { const j = ["house.js", "you.js", "notes.txt", "shadow.js", "Bin"].indexOf(name); return at(26 + 25, 22 + j * 82 + 30); };
    assert.equal(await page.evaluate(() => window.__dh.deskHit(51, 22 + 2 * 82 + 30)), "notes.txt");
    await page.mouse.click(...(await icon("notes.txt")));
    assert.equal(await page.evaluate(() => window.__dh.st().desk.open), "notes.txt");
    await page.mouse.click(...(await icon("Bin")));
    await page.waitForTimeout(500);
    assert.ok(await page.evaluate(() => window.__dh.st().desk.bin > 0.2), "the Bin spills");
    await page.mouse.click(...(await icon("house.js")));
    assert.equal(await page.evaluate(() => window.__dh.st().scene), "title", "house.js builds a new house");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("the house remembers: come back and it says how long you were gone, and the rows of the house you left slide", { skip }, async () => {
  const { page, errors, close, url } = await open("/");
  try {
    assert.equal(await page.evaluate(() => window.__dh.goneFor(3 * 3600e3 + 5 * 60e3)), "3 hours, 5 minutes");
    assert.equal(await page.evaluate(() => window.__dh.goneFor(1000)), "1 second");
    assert.equal(await page.evaluate(() => window.__dh.awayLine()), null, "a reload isn't leaving");
    assert.equal(await page.evaluate(() => window.__dh.goneFor(2 * 86400e3 + 3600e3)), "2 days, 1 hour");
    // you left 2 hours ago (only the time and the house's seed are kept)
    // (set as the next page loads: leaving this one saves a fresh time, as it should)
    await page.addInitScript(() => { if (!sessionStorage.getItem("once")) { sessionStorage.setItem("once", "1"); localStorage.setItem("shift-left", JSON.stringify({ t: Date.now() - 2 * 3600e3 - 60e3, seed: 4242 })); } });
    await page.goto(url + "/"); await page.waitForFunction(() => window.__dh);
    assert.equal(await page.evaluate(() => window.__dh.awayLine()), "You left. I counted: 2 hours, 1 minute.");
    const before = await page.evaluate(() => window.__dh.st().g.map((r) => r.map((c) => c.id).join()));
    await page.waitForFunction(() => window.__dh.st().shuffle.done, null, { timeout: 10000 });
    const after = await page.evaluate(() => window.__dh.st().g.map((r) => r.map((c) => c.id).join()));
    assert.notDeepEqual(after, before, "the rooms shuffled while you were away");
    // starting plays a fresh, solvable house, not the shuffled one
    await page.keyboard.press("Enter");
    const s = await page.evaluate(() => { const st = window.__dh.st(); return { scene: st.scene, decor: !!st.decor, line: window.__dh.awayLine() }; });
    assert.deepEqual(s, { scene: "play", decor: false, line: null });
    // leaving saves the time again
    await page.evaluate(() => document.dispatchEvent(new Event("visibilitychange")));
    await page.evaluate(() => dispatchEvent(new Event("pagehide")));
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem("shift-left")));
    assert.deepEqual(Object.keys(saved).sort(), ["seed", "t"], "only a time and a seed");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("holding Shift slides the house over a room and snaps back; the puzzle doesn't change and clicks wait", { skip }, async () => {
  const { page, errors, at, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => window.__dh.begin()); await page.waitForTimeout(100);
    const grid = () => page.evaluate(() => JSON.stringify(window.__dh.st().g));
    const g0 = await grid();
    await page.keyboard.down("Shift");
    await page.waitForFunction(() => window.__dh.shiftK() >= 1, null, { timeout: 4000 });
    assert.equal(await grid(), g0, "only the drawing moves");
    const wr = await page.evaluate(() => window.__dh.st().wordRects[0]);
    await page.mouse.click(...(await at(wr.x + wr.w / 2, wr.y + wr.h / 2)));
    assert.equal(await page.evaluate(() => window.__dh.st().moves), 0, "clicks wait while it's held over");
    assert.ok(["Put me down.", "That tickles.", "I'm load-bearing, you know.", "Shift happens."].includes(await page.evaluate(() => window.__dh.st().voice.text)));
    await page.keyboard.up("Shift");
    await page.waitForFunction(() => window.__dh.shiftK() === 0, null, { timeout: 4000 });
    assert.equal(await grid(), g0);
    // a quick tap (like Sticky Keys presses) doesn't slide it
    await page.keyboard.press("Shift"); await page.waitForTimeout(100);
    assert.equal(await page.evaluate(() => window.__dh.shiftK()), 0);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("on touch, the first tap on a word previews it and the second changes it", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const context = await browser.newContext({ viewport: { width: 960, height: 600 }, hasTouch: true });
    const page = await context.newPage(), errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    await page.evaluate(() => window.__dh.begin()); await page.waitForTimeout(100);
    const wr = await page.evaluate(() => window.__dh.st().wordRects[0]);
    const xy = await page.evaluate(([x, y]) => { const r = document.getElementById("game").getBoundingClientRect(); return [r.left + x * r.width / 960, r.top + y * r.height / 600]; }, [wr.x + wr.w / 2, wr.y + wr.h / 2]);
    await page.touchscreen.tap(...xy);
    let s = await page.evaluate(() => ({ moves: window.__dh.st().moves, preview: !!window.__dh.st().preview }));
    assert.deepEqual(s, { moves: 0, preview: true }, "first tap previews");
    await page.touchscreen.tap(...xy);
    assert.equal(await page.evaluate(() => window.__dh.st().moves), 1, "second tap changes it");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("the house speaks one line at a time: a new line waits its turn, and each stays up long enough to read", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { window.__dh.begin(); window.__dh.hush(); window.__dh.line("Achoo. ...Sorry. Dust."); window.__dh.line("Psst. The little boxes. Tick one. I never said that."); });
    const v = () => page.evaluate(() => { const x = window.__dh.st().voice; return x && { text: x.text, len: x.len }; });
    const first = await v();
    assert.equal(first.text, "Achoo. ...Sorry. Dust.", "the second line didn't cut off the first");
    assert.ok(first.len >= 4, "at least four seconds on screen");
    await page.evaluate(() => { window.__dh.st().voice.t = 99; });
    await page.waitForFunction(() => { const x = window.__dh.st().voice; return x && x.text.startsWith("Psst"); }, null, { timeout: 4000 });
    assert.ok((await v()).len > first.len, "a longer line stays up longer");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("an urgent line cuts in, but the line it cut off comes back after it", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { window.__dh.begin(); window.__dh.hush(); window.__dh.line("Achoo. ...Sorry. Dust."); });
    const voice = () => page.evaluate(() => window.__dh.st().voice && window.__dh.st().voice.text);
    await page.keyboard.press("Control+z"); assert.equal(await voice(), "Undo: the moon.", "the urgent line speaks at once");
    await page.evaluate(() => { window.__dh.st().voice.t = 99; });
    await page.waitForFunction(() => { const x = window.__dh.st().voice; return x && x.text.startsWith("Achoo"); }, null, { timeout: 4000 });
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("floating words stack instead of printing over each other, and stay off the sheet", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const f = await page.evaluate(() => { window.__dh.begin(); const s = window.__dh.st(); s.floats = [];
      window.__dh.float(300, 300, "it's in the next room"); window.__dh.float(310, 300, "a torn page (1 of 3)"); window.__dh.float(640, 200, "it caught you: the house changed a step");
      return s.floats.map((x) => ({ x: x.x - 40, y: x.y, w: x.w })); });
    assert.ok(Math.abs(f[0].y - f[1].y) >= 22, "the second line moved clear of the first");
    assert.ok(f[2].x + f[2].w <= 648, "a long line near the sheet is pulled back onto the house side");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("on a touch screen the sheet says tap, not point and click", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const t = await page.evaluate(() => { window.__dh.touchy(true); const a = window.__dh.tapWords("Point at a box. The house shows what it would do: dashed rooms are where you could walk after. Click to tick it.");
      window.__dh.touchy(false); return { a, b: window.__dh.tapWords("Click the room to walk there.") }; });
    assert.ok(/^Tap a box once/.test(t.a) && /Tap it again to tick it\.$/.test(t.a) && !/click|point/i.test(t.a), t.a);
    assert.equal(t.b, "Click the room to walk there.", "a mouse still reads click");
    await page.evaluate(() => { window.__dh.touchy(true); window.__dh.begin(); }); await page.waitForTimeout(300);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("one absurd thing per floor early on, and floor 1 nudges you if you sit still", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const G = () => page.evaluate(() => window.__dh.gag());
    const voice = () => page.evaluate(() => window.__dh.st().voice && window.__dh.st().voice.text);
    await page.evaluate(() => window.__dh.begin());
    // a joke never lands on top of another line: with the house still talking, the sneeze waits
    await page.evaluate(() => { const st = window.__dh.st(); window.__dh.hush(); window.__dh.line("You come back. You always come back."); st.sinceStart = 12.5; }); await page.waitForTimeout(150);
    assert.equal((await G()).gag, false, "no sneeze while a line is up");
    await page.evaluate(() => { window.__dh.hush(); window.__dh.st().sinceStart = 12.5; }); await page.waitForTimeout(150);
    assert.equal((await G()).gag, true); assert.equal(await voice(), "Achoo. ...Sorry. Dust.");
    await page.evaluate(() => { window.__dh.hush(); window.__dh.st().sinceStart = 31; }); await page.waitForTimeout(150);
    assert.equal((await G()).nudged, true); assert.equal(await voice(), "Psst. The little boxes. Tick one. I never said that.");
    assert.match(await page.evaluate(() => window.__dh.st().hint.text), /^Hint: /, "and the hint frames the word to click");
    assert.equal(await page.evaluate(() => window.__dh.st().total.hints), 0, "the nudge isn't counted as a hint you asked for");
    // floor 2: the shadow wakes and holds up a sign
    await page.evaluate(() => { window.__dh.newGame(99, 2); window.__dh.begin(); const st = window.__dh.st(); window.__dh.edit(window.__dh.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "row" || l.kind === "swap"), 1); st.sinceStart = 9; window.__dh.hush(); });
    // it waits for the shadow's wake-up line to finish first
    await page.waitForFunction(() => window.__dh.gag().sign, null, { timeout: 12000 });
    // floor 3: your first flip gets the sticker
    await page.evaluate(() => { window.__dh.newGame(null, 3); window.__dh.begin(); const D = window.__dh, st = D.st(); D.edit(D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "flip"), 1); });
    assert.equal((await G()).sticker, true);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("the house never hands you the exit: its moves don't shorten your way out or let you skip the floor's new word", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const bad = await page.evaluate(() => {
      const D = window.__dh, out = [];
      for (const [floor, seeds] of [[2, [1, 2, 3, 5, 7, 11, 13, 17, 19, 23, 29, 31]], [3, [null]]]) for (const seed of seeds) {
        D.newGame(seed, floor); D.begin(); const st = D.st(); st.shadow.mode = "hunt";
        const nw = floor === 2 ? "swap" : "flip";
        // try each of your own first moves, then see what the house would answer with
        const first = D.edits(D.byId(st.g, st.player.id));
        const g0 = D.clone(st.g);
        for (const [li, dir] of first) {
          st.g = D.clone(g0); D.applyEdit(st.g, st.player.id, li, null, dir);
          const base = D.solve(st.g, st.player.id, st.h.lockIds, false, 3), need = base ? base.length : 4;
          const m = D.pickHouseMove(); if (!m) continue;
          const p = D.solve(m.g, st.player.id, st.h.lockIds, false, 3);
          if (!p || p.length < need) out.push({ floor, seed, li, dir, need, got: p && p.length });
          else if (base && need > 0 && !D.solve(st.g, st.player.id, st.h.lockIds, false, need, nw) && D.solve(m.g, st.player.id, st.h.lockIds, false, p.length, nw)) out.push({ floor, seed, li, dir, skip: nw });
        }
      }
      return out;
    });
    assert.deepEqual(bad, []);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("floor 1 keeps nudging a lost player, and a hint follows the house's moves", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => window.__dh.begin()); await page.waitForTimeout(150);
    await page.evaluate(() => { const st = window.__dh.st(); st.moves = st.h.par + 4; st.sinceStart = 11; st.gag = true; window.__dh.hush(); });
    await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.__dh.st().nudge.n), 1, "clicking around but lost still gets a nudge");
    await page.evaluate(() => { window.__dh.hush(); window.__dh.st().sinceStart += 26; }); await page.waitForTimeout(150);
    assert.equal(await page.evaluate(() => window.__dh.st().nudge.n), 2, "and again later");
    assert.equal(await page.evaluate(() => window.__dh.st().voice.text), "Still lost? That one. The yellow frame. I'm not helping.");
    // ask for a hint, then the house makes a move that cuts you off from the room it named: the hint follows
    const r = await page.evaluate(() => {
      const D = window.__dh;
      for (const seed of [99, 1, 2, 3, 5, 7, 11, 13]) {
        D.newGame(seed, 1); D.begin(); const st = D.st(); D.hint(); const h = st.hint;
        if (!h || h.id == null || h.id === st.player.id) continue;
        const m = D.houseMoves(st.g, st.player.id, st.shadow.id, false).find((m) => !D.reach(m.g, st.player.id).has(h.id));
        if (!m) continue;
        D.houseMove(m); st.anim = null;
        return { tried: true, ok: st.hint.id == null || D.reach(st.g, st.player.id).has(st.hint.id) };
      }
      return { tried: false };
    });
    assert.ok(r.tried, "found a house move that cuts the hinted room off");
    const ok = r.ok;
    assert.ok(ok, "the hint points somewhere you can go");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// CH's picks: floor 1 is calm (no counter-moves), the last floor's chase starts only once the door is in reach (so
// its own puzzle still counts), and the chase lets you go after about half a minute, with no drag back to the start.
test("floor 1 has no counter-moves; floor 3's lock waits for the door; the chase is short and never drags you back", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { const D = window.__dh; D.begin(); const st = D.st(); st.gag = true; D.edit(D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "row"), 1); });
    await page.waitForTimeout(3500);
    assert.equal(await page.evaluate(() => window.__dh.st().houseNext || window.__dh.st().total.house || 0), 0, "floor 1: the house doesn't answer");
    // floor 3: open a lock where the door isn't in reach: no finale yet
    const r = await page.evaluate(() => {
      const D = window.__dh;
      for (let i = 0; i < 30; i++) {
        D.newGame(null, 3); D.begin(); const st = D.st(); st.gag = true;
        for (const l of st.h.lockIds) { st.player.id = l; if (D.reach(st.g, l).has(st.g[2][0].id)) continue;
          D.edit(D.byId(st.g, l).lines.findIndex((x) => x.kind === "lock"), 1); return { found: true }; }
      }
      return { found: false };
    });
    assert.ok(r.found, "a floor-3 lock without the door in reach");
    await page.waitForTimeout(400);
    assert.deepEqual(await page.evaluate(() => [window.__dh.st().unlocked, !!window.__dh.st().finale]), [true, false], "unlocked, but no chase yet");
    // bring the door into reach: the chase starts
    await page.evaluate(() => { const st = window.__dh.st(); st.player.id = st.g[2][0].id; });
    await page.waitForFunction(() => !!window.__dh.st().finale, null, { timeout: 4000 });
    await page.evaluate(() => { window.__dh.st().tear.t = 99; });
    await page.waitForFunction(() => !window.__dh.st().tear, null, { timeout: 4000 });
    assert.ok(await page.evaluate(() => { const st = window.__dh.st(); return !!window.__dh.path(st.g, st.shadow.id, st.player.id); }), "the chase starts with the shadow able to reach you");
    // caught in the chase (CH 11-20: "it just let me go"): no drag back and no game over, but it costs a grab and
    // you're thrown clear of it. The first 3 s after unlocking are safe, so the test skips past them.
    await page.waitForFunction(() => !window.__dh.st().anim, null, { timeout: 4000 }); // the house finishes turning over
    const c = await page.evaluate(() => { const st = window.__dh.st(); st.unlockAt = -99; st.graceUntil = -99; const me = st.player.id; st.player.way = null; st.shadow.id = me; st.shadow.fx = st.player.fx; st.shadow.way = null; return { me, grabs: st.grabs }; });
    await page.waitForFunction((g) => window.__dh.st().grabs > g || window.__dh.st().scene !== "play", c.grabs, { timeout: 4000 });
    const after = await page.evaluate(() => { const st = window.__dh.st(); return { scene: st.scene, me: st.player.id, sh: st.shadow.id, grabs: st.grabs }; });
    assert.equal(after.scene, "play", "no drag back");
    assert.equal(after.grabs, c.grabs + 1, "the grab counts");
    assert.notEqual(after.me, after.sh, "and you're apart again");
    // the front door holds shut while it's still chasing
    await page.evaluate(() => { const st = window.__dh.st(); st.unlockAt = st.floorT + 99; st.player.id = st.g[2][0].id; st.player.way = null; st.shadow.timer = 99; st.shadow.way = null; window.__dh.walk(st.g[2][0].id, true); }); // (kept safe from another grab here: this part is about the door)
    await page.waitForFunction(() => !window.__dh.st().player.way, null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__dh.st().scene), "play", "the door won't open yet");
    assert.ok(await page.evaluate(() => window.__dh.st().player.fx >= 0), "pushed back inside, not left on the doorstep");
    assert.ok(await page.evaluate(() => window.__dh.st().floats.some((f) => f.text.includes("not yet"))), "the door says not yet");
    // a second try right away doesn't stack a second label
    await page.evaluate(() => { const st = window.__dh.st(); window.__dh.walk(st.g[2][0].id, true); });
    await page.waitForFunction(() => !window.__dh.st().player.way, null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__dh.st().floats.filter((f) => f.text.includes("not yet")).length), 1);
    // until it gives up, what's lit is where you can run, not a way to the door
    assert.ok(await page.evaluate(() => { const D = window.__dh, st = D.st(); const R = [...D.reach(st.g, st.player.id)].sort().join(); return [...st.finalePath].sort().join() === R; }));
    // and about half a minute in, it gives up and stops sliding
    await page.evaluate(() => { window.__dh.st().finale.t = 31; });
    await page.waitForFunction(() => window.__dh.st().finale.giveUp, null, { timeout: 4000 });
    assert.equal(await page.evaluate(() => window.__dh.st().voice.text), "Fine. Go. I'll keep the light on.");
    assert.ok(await page.evaluate(() => { const st = window.__dh.st(); return !!window.__dh.path(st.g, st.player.id, st.g[2][0].id); }), "a way to the door is open");
    // now the door opens
    await page.evaluate(() => { const st = window.__dh.st(); st.shadow.timer = 99; st.shadow.way = null; window.__dh.walk(st.g[2][0].id, true); });
    await page.waitForFunction(() => window.__dh.st().scene === "end", null, { timeout: 8000 });
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// The critic's pass (11-04): a chase you can follow, no cheap grabs, words that never scramble, no dead floor,
// and the dark rooms still show their doorways and names.
test("the chase: a slide about every 4 s, and each line said once, six at most", { skip }, async () => {
  const { page, errors, close } = await open("/");
  try {
    for (let run = 0; run < 4; run++) {
    const r = await page.evaluate(() => {
      const D = window.__dh; D.newGame(null, 3); D.begin(); const st = D.st(); st.gag = true; st.faced = true; st.floorT = 9; st.player.id = st.h.lockIds[0];
      D.edit(D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "lock"), 1); st.player.id = st.g[2][0].id; st.anim = null;
      D.tick(0.05, 2); if (!st.finale) return { started: false };
      st.tear.t = 99; D.tick(0.05, 1);
      // you keep trying the front door the whole time (it says "not yet")
      const said = [], at = [], shown = []; let v = null, a = null;
      for (let i = 0; i < 800 && !st.finale.giveUp; i++) {
        if (!st.player.way && !st.anim) D.walk(st.g[2][0].id, true);
        D.tick(0.05, 1); if (st.voice && st.voice !== v) { if (v) shown.push(v.t); v = st.voice; said.push(v.text); } if (st.anim && st.anim !== a) { a = st.anim; if (a.kind === "row") at.push(st.finale.t); }
      }
      const gaps = at.slice(1).map((t, i) => t - at[i]);
      return { started: true, said, slides: at.length, gap: Math.min(...gaps), giveUp: !!st.finale.giveUp, shortest: Math.min(99, ...shown) };
    });
    assert.ok(r.started, "the finale started");
    assert.ok(r.giveUp, "and it lets you go");
    assert.ok(r.gap >= 3.9, `slides at least ~4 s apart (closest ${r.gap.toFixed(2)} s)`);
    assert.ok(r.slides >= 5, `slides ${r.slides}: it still chases`);
    const dupes = r.said.filter((t, i) => r.said.indexOf(t) !== i);
    assert.deepEqual(dupes, [], `no line twice: ${r.said.join(" | ")}`);
    assert.ok(r.said.length <= 6, `at most six lines in the chase: ${r.said.join(" | ")}`);
    assert.ok(r.said.filter((t) => t.startsWith("Not yet")).length <= 1, "it says \"not yet\" once");
    assert.ok(r.shortest >= 2.5, `each line stays up to be read (shortest ${r.shortest.toFixed(2)} s)`);
    }
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("no cheap grabs: the house never slides the shadow right up next to you", { skip }, async () => {
  const { page, errors, close } = await open("/");
  try {
    const bad = await page.evaluate(() => {
      const D = window.__dh, out = []; let tried = 0;
      for (let seed = 1; seed < 40; seed++) for (let mix = 0; mix < 6; mix++) {
        D.newGame(seed, 2); D.begin(); const st = D.st(); st.shadow.mode = "hunt";
        // a few of your own words first, so the house is in all sorts of states
        for (let e = 0; e < mix; e++) { const room = D.byId(st.g, st.player.id), es = D.edits(room); if (!es.length) break; const [li, d] = es[(e * 7 + seed) % es.length]; D.applyEdit(st.g, room.id, li, null, d); }
        // the shadow two rooms or more away, in each room it could be
        for (const row of st.g) for (const room of row) {
          if (room.id === st.player.id) continue; st.shadow.id = room.id;
          const before = D.path(st.g, st.shadow.id, st.player.id), b = before ? before.length - 1 : 9; if (b < 2) continue;
          const m = D.pickHouseMove(); if (!m) continue; tried++; const p = D.path(m.g, st.shadow.id, st.player.id), a = p ? p.length - 1 : 9; if (a <= 1) out.push(seed);
        }
      }
      return { out, tried };
    });
    assert.ok(bad.tried > 500, "picked plenty of house moves");
    assert.deepEqual(bad.out, []);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("the yellow words you click never scramble when the house glitches", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { window.__dh.begin(); const st = window.__dh.st(); st.floorT = 9; st.gag = true; window.__dh.hush(); });
    await page.mouse.move(5, 5); await page.waitForTimeout(200);
    // record every string drawn while the glitch is at full strength
    const drawn = await page.evaluate(async () => {
      const P = CanvasRenderingContext2D.prototype, orig = P.fillText, out = [];
      window.__dh.st().glitch = 999; await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      P.fillText = function (t, ...a) { out.push(String(t)); return orig.call(this, t, ...a); }; window.__dh.tapTyped(true); // (the page strikes its letters one by one: read its lines whole)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));
      P.fillText = orig; return out.concat(window.__dh.tapTyped(false));
    });
    const room = await page.evaluate(() => { const st = window.__dh.st(); return st.g.flat().find((r) => r.id === st.player.id).lines.map((l) => l.kind); });
    assert.ok(room.includes("row"), "this room has a row line");
    assert.ok(drawn.includes("WEST") && drawn.includes("EAST"), `the words come out as written (${drawn.filter((t) => t.length < 8).slice(0, 12).join(",")})`);
    assert.ok(await page.evaluate(() => window.__dh.st().glitch > 100), "and the glitch was on the whole time");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("never a dead floor: after a grab, if no way out is left, the house puts the floor back", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const r = await page.evaluate(() => {
      const D = window.__dh; D.newGame(99, 2); D.begin(); const st = D.st();
      for (const row of st.g) for (const room of row) { room.l = room.r = room.up = room.down = false; room.lines = room.lines.filter((l) => l.kind === "lock"); }
      const dead = !D.solve(st.g, st.h.startId, st.h.lockIds, false, 4);
      D.dragBack();
      return { dead, ok: !!D.solve(st.g, st.player.id, st.h.lockIds, false, 4) };
    });
    assert.ok(r.dead, "the test floor really had no way out");
    assert.ok(r.ok, "after the grab there is a way out again");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// Playtest round 1 (11-19): both blind testers quit on floor 2. The house's next move made the hint wrong, the page
// changed under a click, a grab felt like the house reshuffled, and "no way there" never said why.
test("floor 2 fairness: a hint holds the house off, reading holds its move, a grab costs a step, no way says why", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const r = await page.evaluate(() => {
      const D = window.__dh, out = {};
      // a hint you asked for: the house won't pick a move until you've made it (or 30 s pass)
      let held = 0, after = 0;
      for (const seed of [99, 1, 2, 3, 5, 7, 11, 13]) {
        D.newGame(seed, 2); D.begin(); const st = D.st(); st.shadow.mode = "hunt"; D.hint();
        if (!st.hint || !st.hint.text.startsWith("Hint:")) continue;
        if (D.pickHouseMove() === null && D.hintHolds()) held++;
        st.hintAt = st.floorT - 31; if (!D.hintHolds() && D.pickHouseMove()) after++;
      }
      out.held = held; out.after = after;
      // pointing at a word: the house's warned move waits (up to 2.5 s more) instead of landing under the click
      for (const seed of [99, 1, 2, 3, 5, 7, 11, 13]) {
        D.newGame(seed, 2); D.begin(); const st = D.st(); st.shadow.mode = "hunt"; st.hint = null; const m = D.pickHouseMove(); if (!m) continue;
        st.houseNext = { t: 1.5, move: m, code: "" }; st.hover = { type: "word", li: 0, dir: 1 };
        D.houseTick(0.5); out.waited = !!st.houseNext;
        st.hover = null; D.houseTick(0.05); out.landed = !st.houseNext; break;
      }
      // a grab (CH 11-20: "it just let me go"): it costs you, the house changes a step and throws you clear, but the floor stays winnable
      D.newGame(99, 2); D.begin(); const st = D.st(); const ed = st.edits || 0, gr = st.grabs || 0; st.shadow.id = st.player.id;
      D.dragBack(); out.cost = (st.grabs || 0) === gr + 1; out.away = st.player.id !== st.shadow.id;
      out.same = !!D.solve(st.g, st.player.id, st.h.lockIds, st.unlocked, 8);
      // a room out of reach says what's in the way
      const far = st.g.flat().find((x) => !D.reach(st.g, st.player.id).has(x.id));
      out.why = far ? D.whyNoWay(st.player.id, far.id) : "No way there yet: (all in reach)";
      // you follow the hint: the house still answers (CH 11-20: following hints made the house never move)
      out.spared = null;
      for (const seed of [99, 1, 2, 3, 5, 7, 11, 13, 17, 19]) {
        D.newGame(seed, 2); D.begin(); const s2 = D.st(); s2.shadow.mode = "hunt"; D.hint(); const h = s2.hint;
        if (!h || h.id !== s2.player.id || h.li == null) continue;
        s2.anim = null; D.edit(h.li, h.dir); out.spared = s2.houseNext == null;
        s2.anim = null; s2.lastEdit = null; s2.houseNext = null; const li = D.byId(s2.g, s2.player.id).lines.findIndex((l) => l.kind === "row" || l.kind === "col" || l.kind === "swap");
        if (li >= 0) { D.edit(li, 1); out.nextReplies = s2.houseNext != null; }
        break;
      }
      return out;
    });
    assert.notEqual(r.spared, true, "following the hint still gets a reply from the house");
    assert.notEqual(r.nextReplies, true, "but on floor 2 the move after that gets none (it answers every other move)");
    assert.ok(r.held > 0, "some floor had a hint that held the house off");
    assert.ok(r.after > 0, "and the house moves again once the hint is old");
    assert.ok(r.waited, "the house's move waits while you're pointing at a word");
    assert.ok(r.landed, "and lands once you look away");
    assert.ok(r.cost, "a grab counts against you");
    assert.ok(r.away, "and throws you away from the shadow");
    assert.ok(r.same, "and the floor can still be won after it");
    assert.match(r.why, /^No way there yet: .*(door|ladder|hole|wall|reach)/);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// CH 11-19: the living page. The house types back key by key; your click's old ink dries into a stain in the left
// margin (never on the words); ink drips only when the shadow is near; the claw-out countdown is typed on the page;
// the house's last 4 moves are listed; the ending lays the floors' pages side by side.
test("the living page: margin stains, quick retypes, drips only when it's near, the countdown, the log, the pages at the end", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const r = await page.evaluate(() => {
      const D = window.__dh, out = {}; D.newGame(99, 2); D.begin(); const st = D.st(); st.gag = true; D.hush(); st.houseIdle = -999;
      D.render(); // lays out the page (word boxes, line places)
      const li = D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "row" || l.kind === "swap" || l.kind === "col");
      const word = st.wordRects.find((w) => w.li === li);
      st.anim = null; D.edit(li, word.dir); out.stain = st.stains && st.stains[st.stains.length - 1]; out.word = word; out.len1 = st.retype && st.retype.len;
      for (let i = 0; i < 3; i++) { st.anim = null; st.lastEdit = null; st.houseNext = null; D.render(); const w2 = st.wordRects.find((w) => w.li === li); D.edit(li, w2.dir); }
      out.len4 = st.retype && st.retype.len; out.stains = st.stains.length;
      // drips: none with it far off or asleep, some once it's a room away
      st.shadow.mode = "sleep"; st.drips = []; for (let i = 0; i < 120; i++) D.pageInk(0.05); out.dripsAsleep = st.drips.length;
      st.shadow.mode = "hunt"; const me = st.player.id;
      const next = st.g.flat().find((x) => { const p = D.path(st.g, x.id, me); return p && p.length === 2; });
      if (next) { st.shadow.id = next.id; st.shadow.way = null; D.render(); for (let i = 0; i < 120; i++) D.pageInk(0.05); out.dripsNear = st.drips.length; out.dripsBelow = st.drips.every((d) => d.len >= 0 && d.y > 100); }
      // the countdown is typed on the page only while it's really shut in
      out.countFree = D.tapTyped(true) && (D.render(), D.tapTyped(false)).some((t) => t.startsWith("shadow.trapped"));
      // the house's log keeps its last 4 moves
      for (let i = 0; i < 6; i++) { const m = D.pickHouseMove(); if (!m) break; st.lastHouse = "x" + i; st.houseLog = [st.lastHouse, ...(st.houseLog || [])].slice(0, 4); }
      out.log = (st.houseLog || []).length;
      // the ending: the pages you kept, side by side, then the credits
      D.keepSheet(); D.keepSheet(); D.keepSheet(); out.sheets = st.sheets.length; D.toCredits(); out.scene1 = st.scene; D.tick(0.1, 70); out.scene2 = st.scene;
      return out;
    });
    assert.ok(r.stain, "a click leaves a stain");
    assert.ok(r.stain.x < r.word.x - 20 && r.stain.x < 664, // (the step's number disc sits between the margin and its boxes)
       `the stain sits in the left margin, not on the word (${Math.round(r.stain.x)} vs word at ${Math.round(r.word.x)})`);
    assert.equal(r.len1, 0.4, "the first retypes take 0.4 s");
    assert.equal(r.len4, 0.2, "after three, 0.2 s");
    assert.equal(r.stains, 4, "one stain per change");
    assert.equal(r.dripsAsleep, 0, "no drips while it sleeps");
    assert.ok(r.dripsNear > 3, `drips once it's a room away (${r.dripsNear})`);
    assert.ok(r.dripsBelow, "drips start at the typed lines and run down");
    assert.equal(r.countFree, false, "no countdown while it isn't shut in");
    assert.ok(r.log <= 4, "the house's log keeps 4 moves at most");
    assert.equal(r.sheets, 3); assert.equal(r.scene1, "sheets"); assert.equal(r.scene2, "credits");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// CH 11-16 ("super unpolished"): the dark rooms used to get a second, flat outline drawing pasted over them, a few
// pixels off: every name twice, ladders through the ceiling, red X marks. Now each room's bones are drawn once, in
// its own perspective, and the moon picks them out in the dark.
test("in the dark, each room's name is drawn once, its open doorways show, and pointing at a word lights the rooms it moves", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242&plates=0"); // (the flat house: the photographed one has its own test)
  try {
    await page.evaluate(() => { const D = window.__dh; D.newGame(99, 2); D.begin(); const st = D.st(); st.floorT = 9; st.gag = true; D.hush(); });
    await page.mouse.move(5, 5); await page.waitForTimeout(300);
    const names = await page.evaluate(async () => {
      const P = CanvasRenderingContext2D.prototype, orig = P.fillText, out = [];
      P.fillText = function (t, ...a) { out.push(String(t)); return orig.call(this, t, ...a); }; window.__dh.tapTyped(true); // (the page's lines, whole)
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); P.fillText = orig; out.push(...window.__dh.tapTyped(false));
      const st = window.__dh.st(), frames = Math.max(1, out.filter((t) => t.startsWith("Assembly instructions")).length);
      return st.g.flat().map((r) => [r.name, out.filter((t) => t === r.name).length / frames]);
    });
    for (const [name, n] of names) assert.equal(n, 1, `${name} is written ${n} times a frame`);
    // a dark room far from you with an open west doorway: the doorway's frame is brighter than the wall beside it
    const px = await page.evaluate(() => {
      const D = window.__dh, st = D.st(), me = D.find(st.g, st.player.id), R = D.reach(st.g, st.player.id);
      let best = null; for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) { const r = st.g[y][x]; if (!r.l || R.has(r.id) || Math.abs(x - me.x) + Math.abs(y - me.y) < 2) continue; best = { x, y }; }
      if (!best) return null;
      const G = D.roomGeo(44 + best.x * 150, 74 + best.y * 146), cv = document.getElementById("game"), c = cv.getContext("2d"), k = cv.width / 960;
      const at = ([x, y]) => [...c.getImageData(Math.round(x * k), Math.round(y * k), 1, 1).data];
      return { frame: at(G.side("l", 0.22, 0.4)), wall: at(G.side("l", 0.5, 0.85)) };
    });
    assert.ok(px, "a dark room with an open west doorway");
    assert.ok(px.frame[2] > px.wall[2] + 25, `the doorway's frame shows in the dark (${px.frame} vs ${px.wall})`);
    const wr = await page.evaluate(() => window.__dh.st().wordRects[0]);
    await page.mouse.move(wr.x + wr.w / 2, wr.y + wr.h / 2); await page.waitForTimeout(200);
    const lit = await page.evaluate(() => window.__dh.previewLit().length);
    assert.ok(lit >= 3, `the rooms the word moves light up (${lit})`);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// CH 11-16: "shifting house doesnt have a pause or restart button"
test("pause holds everything still and restart puts the floor back as it began; both are buttons and keys", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { const D = window.__dh; D.newGame(99, 2); D.begin(); const st = D.st(); st.floorT = 9; st.gag = true; D.hush(); });
    await page.waitForTimeout(200);
    const huds = await page.evaluate(() => window.__dh.hudRects().map((r) => r.id));
    assert.deepEqual(huds, ["pause", "restart", "hint", "mute", "full"]); // (full screen: headless Chromium allows it)
    // Esc pauses: the clock, the shadow and the house hold still
    await page.keyboard.press("Escape");
    const a = await page.evaluate(() => { const st = window.__dh.st(); return { t: st.t, sh: st.shadow.id, fx: st.shadow.fx, p: window.__dh.paused() }; });
    await page.waitForTimeout(500);
    const b = await page.evaluate(() => { const st = window.__dh.st(); return { t: st.t, sh: st.shadow.id, fx: st.shadow.fx }; });
    assert.ok(a.p, "paused"); assert.equal(b.t, a.t, "time stands still"); assert.equal(b.sh, a.sh); assert.equal(b.fx, a.fx);
    // clicking a room while paused does nothing; the card's Resume button resumes
    const moves0 = await page.evaluate(() => window.__dh.st().moves);
    const res = await page.evaluate(() => window.__dh.pauseRects().find((r) => r.id === "resume"));
    await page.mouse.click(res.x + res.w / 2, res.y + res.h / 2);
    assert.equal(await page.evaluate(() => window.__dh.paused()), false, "resumed");
    await page.waitForTimeout(200);
    assert.ok(await page.evaluate((t) => window.__dh.st().t > t, b.t), "time moves again");
    // make a move, then R: same house, back as it began, moves 0
    const before = await page.evaluate(() => { const st = window.__dh.st(); return { g: st.g0.flat().map((r) => r.id), start: st.h.startId, floor: st.floor }; });
    await page.evaluate(() => { window.__dh.edit(0, 1); window.__dh.tick(0.05, 30); });
    assert.equal(await page.evaluate(() => window.__dh.st().moves), moves0 + 1);
    await page.keyboard.press("r");
    const after = await page.evaluate(() => { const st = window.__dh.st(); return { g: st.g.flat().map((r) => r.id), me: st.player.id, moves: st.moves, floor: st.floor, scene: st.scene }; });
    assert.deepEqual(after.g, before.g, "the rooms are back where they began");
    assert.equal(after.me, before.start); assert.equal(after.moves, 0); assert.equal(after.floor, before.floor); assert.equal(after.scene, "play");
    // the Restart button does the same
    await page.evaluate(() => { window.__dh.edit(0, 1); window.__dh.tick(0.05, 30); });
    const rb = await page.evaluate(() => window.__dh.hudRects().find((r) => r.id === "restart"));
    await page.mouse.click(rb.x + rb.w / 2, rb.y + rb.h / 2);
    assert.equal(await page.evaluate(() => window.__dh.st().moves), 0, "the button restarts too");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// Critic round 2 (11-05): phones held upright, colorblind players, doorways at a glance, the tear's frame cost
test("a phone held upright gets the house's \"I'm wider than this.\" card, and the game waits until it's turned", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const ctx = await browser.newContext({ ...createRequire(import.meta.url)("playwright").devices["iPhone 13"] });
    const page = await ctx.newPage(), errors = []; page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`); await page.waitForFunction(() => window.__dh);
    const look = () => page.evaluate(() => ({ card: getComputedStyle(document.getElementById("turn")).display, canvas: getComputedStyle(document.getElementById("game")).display, t: window.__dh.st().t, up: window.__dh.upright() }));
    const a = await look(); await page.waitForTimeout(400); const b = await look();
    assert.equal(a.card, "flex"); assert.equal(a.canvas, "none"); assert.ok(a.up);
    assert.equal(b.t, a.t, "the house waits");
    assert.match(await page.textContent("#turn"), /I'm wider than this\./);
    await page.setViewportSize({ width: 664, height: 390 }); await page.waitForTimeout(400);
    const c = await look();
    assert.equal(c.card, "none"); assert.equal(c.canvas, "block"); assert.ok(c.t > b.t, "turned sideways, it plays");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("a lock in reach in the preview is tagged in words, not only in red", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => { const D = window.__dh; D.newGame(99, 2); D.begin(); D.st().floorT = 9; D.hush(); });
    await page.mouse.move(5, 5); await page.waitForTimeout(300);
    const hit = await page.evaluate(() => { const D = window.__dh, st = D.st(), room = D.byId(st.g, st.player.id); for (const r of st.wordRects) { const g2 = D.clone(st.g); D.applyEdit(g2, room.id, r.li, null, r.dir); if (st.h.lockIds.some((l) => D.reach(g2, room.id).has(l))) return r; } return null; });
    assert.ok(hit, "a word on this floor brings a lock into reach");
    await page.mouse.move(hit.x + hit.w / 2, hit.y + hit.h / 2); await page.waitForTimeout(200);
    const drawn = await page.evaluate(async () => {
      const P = CanvasRenderingContext2D.prototype, orig = P.fillText, out = [];
      P.fillText = function (t, ...a) { out.push(String(t)); return orig.call(this, t, ...a); };
      await new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))); P.fillText = orig; return out;
    });
    assert.ok(drawn.includes("LOCK IN REACH"), "the paper tag (printed in capitals like the sheet)");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("the screen break draws the game once, not every frame, so the WOW moment stays smooth", { skip }, async () => {
  const { page, errors, close } = await open("/?plates=0"); // (measured against the flat house's frame, the dearer one)
  try {
    const r = await page.evaluate(() => {
      const D = window.__dh; D.newGame(null, 3); D.begin(); const st = D.st(); st.gag = true; st.faced = true; st.floorT = 9;
      const time = (n) => { const a = performance.now(); for (let i = 0; i < n; i++) D.render(); return (performance.now() - a) / n; };
      time(3); const play = time(12);
      st.player.id = st.h.lockIds[0]; D.edit(D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "lock"), 1); st.player.id = st.g[2][0].id; st.anim = null; D.tick(0.05, 2);
      if (!st.tear) return null; st.tear.t = 3; D.render(); return { play, tear: time(12) };
    });
    assert.ok(r, "the tear started");
    assert.ok(r.tear < r.play * 0.7, `a tear frame (${r.tear.toFixed(1)} ms) costs well under a play frame (${r.play.toFixed(1)} ms)`);
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("a desktop window that's tall and narrow still plays (the sideways card is for phones only)", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    for (const vp of [{ width: 760, height: 900 }, { width: 768, height: 1024, hasTouch: true, isMobile: true }]) {
      const { width, height, ...rest } = vp;
      const ctx = await browser.newContext({ viewport: { width, height }, ...rest }); const page = await ctx.newPage();
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`); await page.waitForFunction(() => window.__dh);
      const r = await page.evaluate(() => ({ card: getComputedStyle(document.getElementById("turn")).display, canvas: getComputedStyle(document.getElementById("game")).display, up: window.__dh.upright() }));
      assert.deepEqual(r, { card: "none", canvas: "block", up: false }, `${width}x${height}`);
      await ctx.close();
    }
  } finally { await browser.close(); server.close(); }
});

// The look: the house's code is typed on a cream page beside the house (not a dark editor box), and the title
// card is a page too. Checks the pixels, so it fails if the panel goes back to the old dark box.
test("the sheet is paper and the title is the photographed house", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    const px = (x, y) => page.evaluate(([x, y]) => { window.__dh.render(); const c = document.getElementById("game"); return [...c.getContext("2d").getImageData(x * 2, y * 2, 1, 1).data]; }, [x, y]);
    const paperish = ([r, g, b]) => r > 170 && g > 150 && b > 110 && r > b;
    const lit = await page.evaluate(() => { window.__dh.render(); const d = document.getElementById("game").getContext("2d").getImageData(600, 400, 720, 500).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += d[i] + d[i + 1] + d[i + 2]; return s / (d.length / 4) / 3; });
    assert.ok(lit > 25, `the title is the photographed doll's house, not a dark screen (${Math.round(lit)})`);
    await page.evaluate(() => { window.__dh.begin(); window.__dh.hush(); });
    await page.waitForTimeout(300);
    assert.ok(paperish(await px(720, 420)), "the sheet is paper"); // an empty stretch of the sheet
    assert.ok(await page.evaluate(() => window.__dh.st().wordRects.length > 0), "its words can still be clicked");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// A fresh player got stuck on floor 2 (11-13): the open door ignored clicks, the door line read backwards,
// clicks during the house's moves vanished, and the house moved while they were still reading.
test("floor 2 fixes: an unreachable door says so, doors read open|shut, clicks mid-move wait, reading pauses the house", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    const r = await page.evaluate(() => {
      const D = window.__dh; D.newGame(99, 2); D.begin(); const st = D.st(), g = st.g;
      // 1. the front door is open, but its room is walled off: clicking the door says why, and its room pulses
      st.unlocked = true; st.player.id = g[0][2].id;
      g[2][0].r = false; g[2][1].l = false; g[2][0].up = false; g[1][0].down = false;
      D.walk(g[2][0].id, true);
      const door = { said: st.floats.map((f) => f.text), nag: st.doorNag, onScreen: st.floats.every((f) => f.x > 0 && f.y > 0) };
      // 2. a door line shows both words; only the one that isn't true now can be clicked, and clicking it makes it true
      const me = D.byId(g, st.player.id); me.lines.push({ kind: "door", side: "west" }); const li = me.lines.length - 1, before = me.l;
      D.render(); const rects = st.wordRects.filter((w) => w.li === li);
      D.edit(li, rects[0].dir); D.tick(0.05, 30);
      const doorLine = { rects: rects.length, flipped: me.l === !before };
      // 3. a word clicked while the rooms are moving happens once they settle, instead of vanishing
      st.houseNext = null; const ri = me.lines.findIndex((l) => l.kind === "row" || l.kind === "swap");
      st.anim = { kind: "swap", y: 0, a: 0, b: 1, t: 0 }; const m0 = st.moves; D.edit(ri, 1);
      const during = st.moves; D.tick(0.05, 30);
      const queue = { during: during - m0, after: st.moves - m0 };
      // ...but a double-click on the word that just moved the house is one click, not two (it would undo itself)
      st.houseNext = null; const m1 = st.moves; D.edit(ri, 1); D.edit(ri, 1); D.tick(0.05, 30); queue.double = st.moves - m1;
      // 4. while you point at something, the house doesn't count you as sitting still
      st.houseNext = null; st.anim = null; st.houseIdle = 0; st.shadow.mode = "hunt"; st.hover = { type: "room", id: g[0][0].id };
      D.tick(0.05, 10); const reading = st.houseIdle;
      st.hover = null; D.tick(0.05, 10); const idle = st.houseIdle;
      return { door, doorLine, queue, reading, idle };
    });
    assert.ok(r.door.said.includes("no way to the door yet"), `the door says why: ${r.door.said}`);
    assert.ok(r.door.nag > 0 && r.door.onScreen);
    assert.equal(r.doorLine.rects, 1, "only the other word is a choice");
    assert.ok(r.doorLine.flipped);
    assert.equal(r.queue.during, 0); assert.equal(r.queue.after, 1, "the click mid-move still counts");
    assert.equal(r.queue.double, 1, "a double-click is one move");
    assert.equal(r.reading, 0); assert.ok(r.idle > 0);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// The second fresh player got through, but floor 3 sagged: the flip preview drew its frames on the house as it is,
// dead-end ladders looked walkable, the hint walked them into the shadow, and the end counted "it let go" as a grab.
test("floor 3 fixes: the flip preview draws the flipped house, dead ends are marked, the hint warns, grabs count catches", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    const r = await page.evaluate(() => {
      const D = window.__dh; D.newGame(null, 3); D.begin(); const st = D.st();
      // 1. point at the flip: while it's drawn, the house drawn is the flipped one, and afterward it's put back
      const me = D.byId(st.g, st.player.id); let li = me.lines.findIndex((l) => l.kind === "flip");
      if (li < 0) { me.lines.push({ kind: "flip" }); li = me.lines.length - 1; }
      D.render(); const fr = st.wordRects.filter((w) => w.li === li);
      st.hover = { type: "word", li, dir: fr[0].dir };
      const g0 = st.g; D.render();
      return { flipRects: fr.length, g0Same: st.g === g0 };
    });
    assert.equal(r.flipRects, 1, "upsideDown shows true|false, only the other word is a choice");
    assert.ok(r.g0Same, "drawing the preview leaves the real house alone");
    // the preview itself, through the mouse like a player
    const peek = await page.evaluate(() => {
      const D = window.__dh, st = D.st(), li = D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "flip");
      const w = st.wordRects.find((x) => x.li === li); return { x: w.x + w.w / 2, y: w.y + w.h / 2 };
    });
    const at = async (x, y) => page.evaluate(([x, y]) => { const r = document.getElementById("game").getBoundingClientRect(); return [r.left + x * r.width / 960, r.top + y * r.height / 600]; }, [x, y]);
    await page.mouse.move(...(await at(peek.x, peek.y))); await page.waitForTimeout(150);
    const pv = await page.evaluate(() => { const st = window.__dh.st(); return { flip: !!(st.preview && st.preview.band && st.preview.band.kind === "flip" && st.preview.g) }; });
    assert.ok(pv.flip, "pointing at the flip makes a flipped preview");
    const r2 = await page.evaluate(() => {
      const D = window.__dh, st = D.st();
      // 2. the hint warns when the shadow is next to you
      st.hover = null; st.preview = null; st.shadow.mode = "hunt"; const p = D.find(st.g, st.player.id);
      const nb = [[1, 0], [-1, 0], [0, 1], [0, -1]].map(([dx, dy]) => [p.x + dx, p.y + dy]).find(([x, y]) => x >= 0 && x < 4 && y >= 0 && y < 3 && D.path(st.g, st.g[y][x].id, st.player.id) && D.path(st.g, st.g[y][x].id, st.player.id).length === 2);
      let warned = null; if (nb) { st.shadow.id = st.g[nb[1]][nb[0]].id; D.hint(); warned = /Careful/.test(st.hint.text); }
      st.shadow.id = st.g[p.y === 0 ? 2 : 0][p.x === 0 ? 3 : 0].id; st.shadow.mode = "sleep"; D.hint(); const calm = !/Careful/.test(st.hint.text);
      // 3. a real catch counts; the chase's shove doesn't
      st.total.caught = 0; D.dragBack(); const caught = st.total.caught;
      return { warned, calm, caught };
    });
    if (r2.warned !== null) assert.ok(r2.warned, "the hint warns with the shadow next door");
    assert.ok(r2.calm, "no warning while it sleeps");
    assert.equal(r2.caught, 1);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("with \"reduce motion\" on, no screen shake and lightning is one soft glow, not a hard double flash", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const sample = async (reducedMotion) => {
      const page = await browser.newPage({ reducedMotion }), errors = []; page.on("pageerror", (e) => errors.push(String(e)));
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`); await page.waitForFunction(() => window.__dh);
      const r = await page.evaluate(() => {
        const D = window.__dh, st = D.st(), f = [];
        for (let k = 0; k <= 0.6; k += 0.02) { st.bolt.t = k; f.push(D.flash()); }
        return { calm: D.calm(), f };
      });
      assert.deepEqual(errors, []); await page.close(); return r;
    };
    const fast = await sample("no-preference"), calm = await sample("reduce");
    const rises = (f) => f.some((v, i) => i > 0 && v > f[i - 1] + 1e-9);
    assert.equal(fast.calm, false); assert.ok(rises(fast.f), "normally the lightning flashes twice");
    assert.equal(calm.calm, true); assert.ok(!rises(calm.f), "calm: it only fades, never flashes again");
    assert.ok(Math.max(...calm.f) <= 0.6, "calm: never full white");
    assert.ok(calm.f[0] > 0.3, "calm: still bright enough to show the shadow for a moment");
  } finally { await browser.close(); server.close(); }
});

test("the 3D doll's house: it loads its scans, follows the house when a row slides and when it turns over, and steps aside on a software renderer", { skip, timeout: 600000 }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const open = async (q) => {
      const page = await browser.newPage({ viewport: { width: 960, height: 600 } }), errors = [];
      page.on("pageerror", (e) => errors.push(String(e)));
      // frames are driven by hand below: in a headless browser each 3D frame takes seconds
      await page.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => (window.__stop ? 0 : raf(f)); });
      await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
      await page.goto(`http://127.0.0.1:${server.address().port}/${q}`); await page.waitForFunction(() => window.__dh);
      return { page, errors };
    };
    // 1. headless Chromium draws with SwiftShader (no graphics card): the flat house is the better game there
    const soft = await open("?seed=4242"); await soft.page.waitForTimeout(4000);
    assert.equal(await soft.page.evaluate(() => window.__dh.in3d()), false, "software rendering keeps the flat house");
    assert.deepEqual(soft.errors, []); await soft.page.close();
    // 2. forced on, the 3D house loads and draws into the game's canvas
    const { page, errors } = await open("?seed=4242&3d=1&plates=0"); await page.evaluate(() => { window.__stop = 1; }); // (in play the photographed rooms take over from it: see their test)
    await page.waitForFunction(() => window.__dh.in3d(), null, { timeout: 300000, polling: 1000 });
    const a = await page.evaluate(() => {
      const D = window.__dh, st = D.st(); D.begin(); D.hush(); D.render();
      const p = D.find(st.g, st.player.id), row = st.g[p.y].map((r) => r.id), d = document.getElementById("game").getContext("2d").getImageData(2 * (44 + 75) - 40, 2 * (74 + p.y * 146 + 73) - 40, 80, 80).data;
      // the average color over the middle of the room (one pixel could land on a dark cupboard)
      const px = [0, 1, 2].map((c) => { let t = 0; for (let i = c; i < d.length; i += 4) t += d[i]; return t / (d.length / 4); });
      return { row, before: row.map((id) => D.roomAt3d(id)), calls: D.info3d().calls, px, y: p.y };
    });
    assert.ok(a.calls > 50, "it drew the house");
    assert.ok(a.px[0] + a.px[1] + a.px[2] > 60, "a room shows in the canvas, not the night sky");
    // 3. a row slides east: once it settles, every room of that row has moved one room along in 3D too
    const b = await page.evaluate(() => {
      const D = window.__dh, st = D.st(), li = st.g.flat().find((r) => r.id === st.player.id).lines.findIndex((l) => l.kind === "row");
      D.edit(li, 1); D.tick(1 / 60, 20); D.render(); const mid = D.st().anim && D.st().anim.kind;
      D.tick(1 / 60, 120); D.render(); return { mid, li };
    });
    assert.equal(b.mid, "row");
    const after = await page.evaluate((row) => row.map((id) => window.__dh.roomAt3d(id)), a.row);
    const xs = a.before.map((r) => r.x).sort((u, v) => u - v), step = xs[1] - xs[0];
    a.before.forEach((r, i) => { const want = r.x + step > xs[3] + 1e-3 ? xs[0] : r.x + step; assert.ok(Math.abs(after[i].x - want) < 1e-3, `room ${a.row[i]} slid east in 3D`); assert.equal(after[i].y, r.y); });
    // 4. turned over: the furniture hangs from the ceiling, and floors change places
    const c = await page.evaluate(() => {
      const D = window.__dh; D.newGame(777, 3); D.begin(); D.hush(); const st = D.st(); D.render();
      let m = null; for (const row of st.g) for (const r of row) r.lines.forEach((l, li) => { if (l.kind === "flip") m = { id: r.id, li, dir: 1 }; });
      const top = st.g[0][0].id, y0 = D.roomAt3d(top).y; D.houseMove(m); D.tick(1 / 60, 200); D.render();
      return { flipped: D.roomAt3d(top).flipped, y0, y1: D.roomAt3d(top).y, anim: !!st.anim };
    });
    assert.equal(c.anim, false); assert.equal(c.flipped, true, "upside down: furniture on the ceiling"); assert.ok(c.y1 < c.y0, "the top floor went to the bottom");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// CH 11-17 ("its cross section not open roof. its from the side"; then "that shifting house side view is insaneee"):
// in play the rooms are path-traced pictures taken straight from the side (tools/render), one per room, lights on and
// off. They must move with the rules: each room's picture in its own slot, carried along by a slide, hanging upside
// down when the house turns over, every name on its plate once, and open doorways showing in the posts.
test("the photographed house: each room's picture sits in its slot, slides with its row, turns over with the house, and shows its doorways", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.waitForFunction(() => { const D = window.__dh; D.begin(); return D.plates(); }, null, { timeout: 30000 });
    const grab = () => page.evaluate(() => {
      const D = window.__dh, P = CanvasRenderingContext2D.prototype, di = P.drawImage, ft = P.fillText, imgs = [], txt = [], plates = [];
      P.drawImage = function (im, ...a) { const m = this.getTransform(); if (im && im.src && /plates\/\w+_plate_dark\.png/.test(im.src)) plates.push(im.src.match(/plates\/(\w+)_plate_dark/)[1]); if (im && im.src && /plates\/\w+_(lit|dark)\.jpg/.test(im.src)) imgs.push({ k: im.src.match(/plates\/(\w+)_(lit|dark)/).slice(1), x: m.a * a[0] + m.e, y: m.d * a[1] + m.f, sy: m.d }); return di.call(this, im, ...a); };
      P.fillText = function (t, ...a) { txt.push(String(t)); return ft.call(this, t, ...a); };
      try { D.render(); } finally { P.drawImage = di; P.fillText = ft; }
      const st = D.st(), k = document.getElementById("game").width / 960;
      return { imgs: imgs.map((i) => ({ ...i, x: i.x / k, y: i.y / k, sy: i.sy / k })), txt, plates, g: st.g.map((r) => r.map((x) => ({ id: x.id, name: x.name, l: x.l }))) };
    });
    const at = (f, name) => f.imgs.filter((i) => i.k[0] === name && i.k[1] === "dark").map((i) => [Math.round(i.x), Math.round(i.y), Math.sign(i.sy)]);
    const a = await grab();
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
      const r = a.g[y][x], cell = [44 + x * 150, 74 + y * 146];
      assert.deepEqual(at(a, r.name), [[cell[0], cell[1], 1]], `${r.name}'s picture is in its own slot`);
      assert.equal(a.plates.filter((t) => t === r.name).length, 1, `${r.name}'s name plate is drawn once`);
    }
    // the figures stand on the photographed floor, not above it (CH 11-19: "character floating above floor")
    const feet = await page.evaluate(() => { const D = window.__dh, st = D.st(), p = D.find(st.g, st.player.id); return { y: D.screenPos(st.player.id, 0.5)[1], bottom: 74 + (p.y + 1) * 146 }; });
    assert.ok(feet.bottom - feet.y <= 10, `the doll's feet are on the floor (${feet.bottom - feet.y}px above the room's bottom edge)`);
    // a row slides east: once it settles, each of its rooms' pictures is one slot along (the end one wraps round)
    const row = await page.evaluate(() => { const D = window.__dh, st = D.st(), p = D.find(st.g, st.player.id), li = D.byId(st.g, st.player.id).lines.findIndex((l) => l.kind === "row"); if (li < 0) return null; D.edit(li, 1); D.tick(1 / 60, 150); return p.y; });
    assert.notEqual(row, null, "the start room has a row line");
    const b = await grab();
    for (let x = 0; x < 4; x++) { const was = a.g[row][x].name; assert.deepEqual(at(b, was), [[44 + ((x + 1) % 4) * 150, 74 + row * 146, 1]], `${was} slid one slot east`); }
    // an open doorway: the next room's lamp spills across the floor through it (gone when the door is shut)
    const door = await page.evaluate(() => {
      const D = window.__dh, st = D.st(), c = document.getElementById("game").getContext("2d"), k = c.canvas.width / 960;
      const lum = (x, y) => { const d = c.getImageData(Math.round(x * k) - 3, Math.round(y * k) - 3, 6, 6).data; let t = 0; for (let i = 0; i < d.length; i += 4) t += d[i] + d[i + 1] + d[i + 2]; return t / 36; };
      for (let y = 0; y < 3; y++) for (let x = 1; x < 4; x++) if (st.g[y][x].l && st.g[y][x - 1].lights) {
        const r = st.g[y][x], at = [44 + x * 150 + 13, 74 + y * 146 + 146 - 8]; D.render(); const open = lum(...at); r.l = false; D.render(); const shut = lum(...at); r.l = true; return { open, shut };
      }
      return null;
    });
    assert.ok(door && door.open > door.shut + 6, `light comes through an open doorway (${JSON.stringify(door)})`);
    // turned over: every room's picture is drawn mirrored top to bottom
    await page.evaluate(() => { const D = window.__dh; D.newGame(777, 3); D.begin(); D.hush(); const st = D.st(); let m = null;
      for (const r of st.g.flat()) r.lines.forEach((l, li) => { if (l.kind === "flip") m = { id: r.id, li, dir: 1 }; }); D.houseMove(m); D.tick(1 / 60, 200); });
    const c = await grab();
    assert.ok(c.imgs.length >= 12 && c.imgs.every((i) => i.sy < 0), "upside down, the rooms hang from their ceilings");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// Playtest 11-20 (Rosa, Dev): grabbed again every 4-5 s and quit on floor 2. After a grab there are 6 safe seconds,
// a second grab soon after costs no extra rewrite, a hint is reworded when you change rooms, and the claw-out count
// picks up where it was if the shadow is shut in again soon.
test("after a grab: safe seconds, no snowballing rewrites, hints follow you, a steady claw-out count", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    const r = await page.evaluate(() => {
      const D = window.__dh, out = {};
      D.newGame(99, 2); D.begin(); let st = D.st(); st.shadow.mode = "hunt"; st.sinceStart = 20;
      D.dragBack(); const g1 = st.grabs, h1 = st.total.house || 0;
      // put it right on you during the safe seconds: no second grab
      for (let i = 0; i < 40; i++) { st.shadow.id = st.player.id; st.shadow.fx = st.player.fx; st.shadow.way = null; st.shadow.timer = 99; D.tick(0.05, 1); }
      out.safe = st.grabs === g1 && st.scene === "play";
      // a second grab inside 20 s doesn't change another step
      D.dragBack(); out.noSnowball = (st.total.house || 0) === h1 && st.grabs === g1 + 1;
      // a hint worded for one room is reworded once you're in another
      D.newGame(99, 2); D.begin(); st = D.st(); st.shadow.mode = "sleep"; D.hint(); const before = st.hint.text, at = st.hint.at;
      const other = [...D.reach(st.g, st.player.id)].find((id) => id !== st.player.id);
      if (other) { st.player.id = other; st.player.way = null; D.tick(0.02, 1); out.reworded = st.hint.at === other; } else out.reworded = true;
      out.before = before; out.at = at;
      return out;
    });
    assert.ok(r.safe, "no grab in the safe seconds after one");
    assert.ok(r.noSnowball, "a second grab soon after doesn't rewrite another step");
    assert.ok(r.reworded, "the hint is reworded for the new room");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

// The last shot is the real doll's house photographed on its desk (CH 11-29 picked it over the drawn desk, laptop and
// black blob): nobody kept, every light in the house is out; the shadow kept, the burnt twin glows in the top-right room.
test("the last shot is the photographed house: lights out for nobody, the burnt twin for the shadow", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } });
    const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242`);
    await page.waitForFunction(() => window.__dh);
    // mean colour of a box, and its most ember-like pixel (red well above green)
    const look = (x, y, w, h) => page.evaluate(([x, y, w, h]) => {
      window.__dh.render(); const d = document.getElementById("game").getContext("2d").getImageData(x * 2, y * 2, w * 2, h * 2).data;
      let lum = 0, ember = 0; for (let i = 0; i < d.length; i += 4) { lum += (d[i] + d[i + 1] + d[i + 2]) / 3; ember = Math.max(ember, d[i] - d[i + 1]); }
      return { lum: lum / (d.length / 4), ember };
    }, [x, y, w, h]);
    const shot = {};
    for (const e of ["free", "keep"]) {
      await page.evaluate((e) => { window.__dh.newGame(5, 1); const st = window.__dh.st(); st.pages = 3; st.scene = "end"; st.endT = 5; window.__dh.choose(e); st.endT2 = 30; }, e);
      await page.waitForTimeout(900); // (the photo loads once the word is chosen)
      shot[e] = { house: await look(470, 120, 300, 300), twin: await look(645, 110, 35, 60) };
    }
    assert.ok(shot.keep.house.lum > 14, `the keep shot is the lit photographed house, not a dark drawn room (${Math.round(shot.keep.house.lum)})`);
    assert.ok(shot.free.house.lum > 4, `the free shot still shows the house (${Math.round(shot.free.house.lum)})`);
    assert.ok(shot.free.house.lum < shot.keep.house.lum * 0.75, `nobody home: the house's lights are out (${Math.round(shot.free.house.lum)} vs ${Math.round(shot.keep.house.lum)})`);
    assert.ok(shot.keep.twin.ember > 70, `the burnt twin's cracks glow in the top-right room (${shot.keep.twin.ember})`);
    assert.ok(shot.free.twin.ember < 45, `nobody stands there when nobody is kept (${shot.free.twin.ember})`);
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// Full screen from inside the game. On itch the game runs in a 960x600 box; itch's own button made the box's frame
// full screen but left the game at 960x600 in the top-left corner (CH 11-29). The game's own button makes the game
// page itself full screen, so the browser stretches it and the house scales to fill the screen.
test("the game's full screen button fills the whole screen, even inside a small embed", { skip }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 1920, height: 1080 } });
    const errors = []; page.on("pageerror", (e) => errors.push(String(e)));
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    const url = `http://127.0.0.1:${server.address().port}/?seed=4242`;
    await page.goto(`http://127.0.0.1:${server.address().port}/README.md`); // (same origin, then a host page around the game, like itch's)
    await page.setContent(`<body style="margin:0;background:#000"><div style="width:960px;height:600px"><iframe src="${url}" style="width:100%;height:100%;border:0" allow="fullscreen"></iframe></div></body>`);
    await page.waitForTimeout(400);
    const game = page.frames().find((f) => f.url().startsWith(url));
    await game.waitForFunction(() => window.__dh);
    await page.waitForTimeout(1800); // (the title's words fade in)
    const r = await game.evaluate(() => window.__dh.fullRect());
    assert.ok(r, "the title shows a full screen button");
    // canvas pixels -> screen pixels inside the 960x600 embed (the canvas fills it)
    await page.mouse.click((r.x + r.w / 2), (r.y + r.h / 2));
    await page.waitForTimeout(800);
    const s = await game.evaluate(() => { const c = document.getElementById("game").getBoundingClientRect(); return { full: !!document.fullscreenElement, scene: window.__dh.st().scene, w: c.width, h: c.height, vw: innerWidth, vh: innerHeight }; });
    assert.equal(s.full, true, "the game page went full screen");
    assert.equal(s.scene, "title", "pressing full screen didn't start the game");
    assert.ok(s.vw >= 1900 && s.vh >= 1060, `the game fills the screen, not its 960x600 box (${s.vw}x${s.vh})`);
    assert.ok(Math.abs(s.h - s.vh) < 2 || Math.abs(s.w - s.vw) < 2, `the house scales up to the screen (${Math.round(s.w)}x${Math.round(s.h)})`);
    // the next click starts the game, and F leaves full screen
    await page.mouse.click(960, 540); await page.waitForTimeout(200);
    assert.equal(await game.evaluate(() => window.__dh.st().scene), "play");
    assert.ok((await game.evaluate(() => window.__dh.hudRects().map((h) => h.id))).includes("full"), "full screen is also on the bottom bar");
    await page.keyboard.press("f"); await page.waitForTimeout(500);
    assert.equal(await game.evaluate(() => !!document.fullscreenElement), false, "F leaves full screen");
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

// Smooth on ordinary PCs: a canvas filter (blur) costs the browser a whole-canvas layer each time it's used, so the
// game must not use one every frame while you play. The padlock's blurred shadow did, and the game ran at ~19 frames a
// second on CH's PC and slowed his whole browser (11-30). It's blurred once now and reused.
test("nothing is blurred with a canvas filter every frame while you play", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => {
      window.__filters = 0; const P = CanvasRenderingContext2D.prototype, d = Object.getOwnPropertyDescriptor(P, "filter");
      Object.defineProperty(P, "filter", { get() { return d.get.call(this); }, set(v) { if (v && v !== "none" && this.canvas.id === "game") window.__filters++; d.set.call(this, v); } });
    });
    for (const fl of [1, 2, 3]) {
      await page.evaluate((fl) => { window.__dh.newGame(4242, fl); window.__dh.st().scene = "play"; }, fl);
      await page.waitForTimeout(400);
      await page.evaluate(() => { window.__filters = 0; for (let i = 0; i < 30; i++) window.__dh.render(); });
      assert.equal(await page.evaluate(() => window.__filters), 0, `floor ${fl}: no canvas filter in 30 frames`);
    }
    assert.deepEqual(errors, []);
  } finally { await close(); }
});

test("the title and the card between floors don't draw the whole 3D house under their pictures (multi-second hangs)", { skip, timeout: 600000 }, async () => {
  const server = await serve(), browser = await chromium.launch();
  try {
    const page = await browser.newPage({ viewport: { width: 960, height: 600 } }), errors = [];
    page.on("pageerror", (e) => errors.push(String(e)));
    // frames are driven by hand: in a headless browser each 3D frame takes seconds
    await page.addInitScript(() => { const raf = window.requestAnimationFrame.bind(window); window.requestAnimationFrame = (f) => (window.__stop ? 0 : raf(f)); });
    await page.route(/fonts\.(googleapis|gstatic)\.com/, (r) => r.abort());
    await page.goto(`http://127.0.0.1:${server.address().port}/?seed=4242&3d=1`); await page.waitForFunction(() => window.__dh);
    await page.evaluate(() => { window.__stop = 1; });
    await page.waitForFunction(() => { const D = window.__dh; D.st().scene = "play"; return D.in3d() && D.plates(); }, null, { timeout: 300000, polling: 1000 }); // (3D and the room pictures both loaded)
    await page.evaluate(() => {
      window.__gl = 0;
      for (const C of [WebGLRenderingContext, WebGL2RenderingContext]) for (const m of ["drawElements", "drawArrays"]) { const o = C.prototype[m]; C.prototype[m] = function (...a) { window.__gl++; return o.apply(this, a); }; }
    });
    // the title too: its photo covers the whole screen (the 3D house's first frame under it froze the page ~4 s on load)
    const title = await page.evaluate(() => { const D = window.__dh; D.newGame(4242, 1); D.st().scene = "title"; window.__gl = 0; for (let i = 0; i < 3; i++) D.render(); return window.__gl; });
    assert.equal(title, 0, `title: no 3D draws under its photo (got ${title})`);
    for (const fl of [1, 2]) {
      const gl = await page.evaluate((fl) => {
        const D = window.__dh; D.newGame(4242, fl); const st = D.st(); st.scene = "floor"; st.endT = 0.8;
        window.__gl = 0; for (let i = 0; i < 3; i++) D.render(); return window.__gl;
      }, fl);
      assert.equal(gl, 0, `leaving floor ${fl}: no 3D draws while the card is up (got ${gl})`);
    }
    assert.deepEqual(errors, []);
  } finally { await browser.close(); server.close(); }
});

test("the ending screens draw no soft shadows on the game's own canvas each frame (the desktop froze a browser)", { skip }, async () => {
  const { page, errors, close } = await open("/?seed=4242");
  try {
    await page.evaluate(() => {
      window.__soft = 0; const P = CanvasRenderingContext2D.prototype, d = Object.getOwnPropertyDescriptor(P, "shadowBlur");
      Object.defineProperty(P, "shadowBlur", { get() { return d.get.call(this); }, set(v) { if (v > 0 && this.canvas.id === "game") window.__soft++; d.set.call(this, v); } });
      const D = window.__dh; D.begin(); D.hush();
      D.newGame(4242, 3, { grabs: 0, total: { moves: 5, par: 5, hints: 0 }, pages: 3, found: [1, 2, 3], said: new Set(), used: new Set(), sheets: [] });
      for (let i = 0; i < 3; i++) D.keepSheet();
    });
    const count = (set) => page.evaluate((set) => { const D = window.__dh, st = D.st(); new Function("D", "st", set)(D, st); D.render(); window.__soft = 0; for (let i = 0; i < 20; i++) { if (st.desk) st.desk.t += 0.05; if (st.tear) st.tear.t += 0.05; if (st.sheetT != null) st.sheetT += 0.05; D.render(); } return window.__soft; }, set);
    // the screen break, out over the desktop with its "not responding" box
    assert.equal(await count("const g = st.g; st.unlocked = true; st.player.id = g[g.length - 1][0].id; st.player.way = null; D.tick(0.016, 1); st.tear.t = 4.6;"), 0, "screen break");
    assert.equal(await count("st.tear = null; st.finale = null; D.toCredits(); st.sheetT = 2;"), 0, "the pages");
    await count("D.openDesk(); st.desk.bin = 0;"); await page.waitForTimeout(600); // (the desktop's picture and the spilled icons are made once, then kept)
    assert.equal(await count("st.desk.bin = 0.5;"), 0, "the desktop, with the Bin spilling");
    assert.equal(await count("st.desk.open = 'notes.txt';"), 0, "the desktop, with notes.txt open");
    assert.deepEqual(errors, []);
  } finally { await close(); }
});
