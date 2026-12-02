// After the ending, the house's window closes and you're left on the desktop it broke out onto. Click a file to
// open it: notes.txt has the torn pages you found, the Bin has every house you ever threw away, and house.js builds
// a new house. Reading only, like clicking a room: nothing here changes the game.
import { clamp } from "./art.js";
import { desktop, ICONS, iconAt, fileIcon, label, SANS } from "./tear.js";

export const BIN_COUNT = 212; // "commit 212: it moved a room tonight." It has been thrown away that many times.
const rnd = (i) => { const v = Math.sin(i * 78.233 + 1.7) * 43758.5453; return v - Math.floor(v); };
const ease = (t) => 1 - Math.pow(1 - t, 3);

export function deskHit(x, y) {
  for (let j = 0; j < ICONS.length; j++) { const r = iconAt(j); if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return ICONS[j][0]; }
  return null;
}

// d = { t, open: null | "notes.txt", bin: null | seconds since it spilled }, pages = [text, ...], words = story text
// The still part (wallpaper, icons, notes.txt, the line at the bottom): full of soft shadows, so the game draws it once
// and keeps the picture (see app.js). drawDeskMoving draws what changes each frame over that picture.
export function drawDeskStill(ctx, G, d, pages, words) {
  desktop(ctx, G, d.open);
  if (d.open === "notes.txt") notes(ctx, G, pages, words);
  caption(ctx, G, words, 0.82, true);
}
export function drawDeskMoving(ctx, G, d, words) {
  iconPic("#e9d9b4", 0.5); iconPic("#f3e4c0", 1.5);
  if (d.bin != null) spill(ctx, G, d.bin);
  caption(ctx, G, words, 0.18 * Math.max(0, Math.sin(d.t * 3)), false); // the line breathes: a plain copy laid over it
}
export function drawDesk(ctx, G, d, pages, words) { drawDeskStill(ctx, G, d, pages, words); drawDeskMoving(ctx, G, d, words); }
// the one thing to do here, readable over the photo
function caption(ctx, G, words, a, soft) {
  if (a <= 0) return;
  const { VW, VH } = G;
  ctx.font = `italic 21px "Libre Caslon Text", Georgia, serif`; ctx.textAlign = "center";
  ctx.save(); if (soft) { ctx.shadowColor = "rgba(0,0,0,0.9)"; ctx.shadowBlur = 10; } ctx.fillStyle = `rgba(239,227,200,${a})`;
  ctx.fillText(words.desk, VW / 2 + 40, VH - 56); ctx.restore(); ctx.textAlign = "left";
}

// The Bin spills: every copy of the house comes pouring out across the desktop, and the newest is still warm.
// (Each copy is the same small picture of an icon, made once: 212 soft shadows a frame froze the browser.)
const iconPics = {};
function iconPic(col, k) {
  const key = col + k; if (iconPics[key] !== undefined) return iconPics[key];
  iconPics[key] = null;
  const c = document.createElement("canvas"), s = 2; c.width = Math.ceil(64 * k * s); c.height = Math.ceil(72 * k * s);
  const x = c.getContext("2d", { willReadFrequently: true }); x.scale(s, s); fileIcon(x, 8 * k, 6 * k, col, k);
  const im = new Image(); im.onload = () => { iconPics[key] = im; }; im.src = c.toDataURL();
  return null;
}
function drawIcon(ctx, x, y, col, k) { const im = iconPic(col, k); if (im) ctx.drawImage(im, x - 8 * k, y - 6 * k, 64 * k, 72 * k); } // (not ready yet: made when the desktop opens, ready long before the Bin is clicked)
function spill(ctx, G, t) {
  const { VW, VH } = G, bin = iconAt(4), bx = bin.x + 10, by = bin.y + 10;
  for (let i = 0; i < BIN_COUNT; i++) {
    const k = ease(clamp((t - i * 0.009) / 0.7, 0, 1)); if (k <= 0) continue;
    const tx = 110 + rnd(i) * (VW - 170), ty = 20 + Math.pow(rnd(i + 400), 0.6) * (VH - 110);
    const x = bx + (tx - bx) * k, y = by + (ty - by) * k - Math.sin(k * Math.PI) * 120;
    ctx.save(); ctx.translate(x, y); ctx.rotate((rnd(i + 900) - 0.5) * 1.2 * k); drawIcon(ctx, -10, -12, "#e9d9b4", 0.5); ctx.restore();
  }
  // the last one, on top, warm
  const k = ease(clamp((t - BIN_COUNT * 0.009 - 0.2) / 0.6, 0, 1));
  if (k > 0) {
    const x = bx + (VW / 2 + 40 - bx) * k, y = by + (VH / 2 - 40 - by) * k - Math.sin(k * Math.PI) * 160;
    const glow = ctx.createRadialGradient(x, y - 2, 4, x, y - 2, 62); glow.addColorStop(0, "rgba(255,217,160,0.55)"); glow.addColorStop(1, "rgba(255,217,160,0)");
    ctx.fillStyle = glow; ctx.fillRect(x - 64, y - 66, 128, 128);
    drawIcon(ctx, x - 30, y - 36, "#f3e4c0", 1.5);
    ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillRect(x - 64, y + 42, 128, 22); label(ctx, `house (${BIN_COUNT + 1}).js`, x, y + 58);
  }
}

// notes.txt: the torn pages, in the same lettering as in the game
function notes(ctx, G, pages, words) {
  const { VW } = G, w = 560, h = 330, x = VW / 2 + 40 - w / 2, y = 70;
  ctx.save(); ctx.shadowColor = "rgba(0,0,0,0.6)"; ctx.shadowBlur = 30; ctx.shadowOffsetY = 10; ctx.fillStyle = "#e8dcc0"; ctx.fillRect(x, y, w, h); ctx.restore();
  ctx.fillStyle = "#2a2b33"; ctx.fillRect(x, y, w, 26); ctx.font = `13px ${SANS}`; ctx.fillStyle = "#d8d8de"; ctx.fillText("notes.txt", x + 10, y + 17); ctx.fillText("×", x + w - 20, y + 18);
  ctx.font = `italic 19px "IM Fell English", Georgia, serif`; ctx.fillStyle = "#2b2119";
  let yy = y + 60;
  if (!pages.length) { ctx.fillText(words.notesEmpty, x + 26, yy); return; }
  for (const p of pages) {
    let line = "";
    for (const wd of p.split(" ")) { const tt = line ? line + " " + wd : wd; if (ctx.measureText(tt).width > w - 52 && line) { ctx.fillText(line, x + 26, yy); yy += 25; line = wd; } else line = tt; }
    if (line) { ctx.fillText(line, x + 26, yy); yy += 25; }
    yy += 16;
  }
}
