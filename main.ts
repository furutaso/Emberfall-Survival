// Emberfall Survival - build entry point.
// Running `node main.ts` writes the static game into game/ so the repo is
// self-contained and reproducible. The game itself is plain HTML/CSS/JS
// with no network requests and no dependencies.

import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { GAME_NAME, buildBanner } from "./vendor/makefun-game.ts";

const root: string = dirname(fileURLToPath(import.meta.url));
const gameDir: string = join(root, "game");

const html: string = String.raw`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Emberfall Survival</title>
<link rel="stylesheet" href="style.css">
</head>
<body>
<main>
  <h1>Emberfall Survival</h1>
  <canvas id="game" width="960" height="540"></canvas>
  <p class="controls">Move: WASD / arrow keys &nbsp;|&nbsp; Gather / attack: E, Space or mouse click &nbsp;|&nbsp; Eat berries: Q &nbsp;|&nbsp; Build campfire: B or 1 &nbsp;|&nbsp; Build wall: V or 2 &nbsp;|&nbsp; Pause: P</p>
</main>
<script src="game.js"></script>
</body>
</html>
`;

const css: string = String.raw`body {
  margin: 0;
  background: #101820;
  color: #e8f0e8;
  font-family: system-ui, -apple-system, "Segoe UI", sans-serif;
  display: flex;
  justify-content: center;
}
main {
  text-align: center;
  padding: 12px;
}
h1 {
  margin: 6px 0 10px;
  font-size: 26px;
  letter-spacing: 1px;
}
canvas {
  width: min(96vw, 960px);
  height: auto;
  border: 3px solid #2c4a2c;
  border-radius: 10px;
  box-shadow: 0 10px 34px rgba(0, 0, 0, 0.55);
  background: #3f7a3a;
}
.controls {
  font-size: 14px;
  color: #b9cdb9;
  margin: 10px 0 4px;
}
`;

const js: string = String.raw`"use strict";
// Emberfall Survival - a small offline 2D survival game.
// Gather wood, berries and stone by day, build a campfire and walls,
// eat to keep hunger up, and fight off wolves at night.

var canvas = document.getElementById("game");
var ctx = canvas.getContext("2d");
var VIEW_W = 960;
var VIEW_H = 540;
var WORLD_W = 1800;
var WORLD_H = 1300;
var DAY_LENGTH = 180; // seconds per full day/night cycle

function mulberry32(seed) {
  return function () {
    seed |= 0; seed = (seed + 0x6D2B79F5) | 0;
    var t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
var rng = mulberry32(20261201);

function rand(min, max) { return min + rng() * (max - min); }
function clamp(v, lo, hi) { return v < lo ? lo : (v > hi ? hi : v); }
function dist(a, b) {
  var dx = a.x - b.x, dy = a.y - b.y;
  return Math.sqrt(dx * dx + dy * dy);
}

var player = {
  x: WORLD_W / 2, y: WORLD_H / 2, r: 16, speed: 195,
  health: 100, hunger: 100, facing: 1, walkPhase: 0, moving: false,
  swing: 0, hurtCooldown: 0
};
var inventory = { wood: 0, berry: 0, stone: 0 };
var trees = [], bushes = [], rocks = [], patches = [];
var campfires = [], walls = [], wolves = [], floaters = [];
var started = false, gameOver = false, paused = false;
var timeOfDay = 0.32; // 0..1, 0.25 sunrise, 0.5 noon, 0.75 sunset
var dayCount = 1;
var wolfTimer = 0;
var keys = {};
var mouse = { x: VIEW_W / 2, y: VIEW_H / 2, down: false };
var lastTime = 0;
var elapsed = 0;

function scatter(count, minGap) {
  var out = [];
  var guard = 0;
  while (out.length < count && guard < count * 40) {
    guard++;
    var p = { x: rand(50, WORLD_W - 50), y: rand(50, WORLD_H - 50) };
    if (dist(p, player) < 130) continue;
    var ok = true;
    for (var i = 0; i < out.length; i++) {
      if (dist(p, out[i]) < minGap) { ok = false; break; }
    }
    if (ok) out.push(p);
  }
  return out;
}

function buildWorld() {
  trees = scatter(72, 46).map(function (p) {
    return { x: p.x, y: p.y, r: 20, hits: 3, size: rand(0.85, 1.25) };
  });
  bushes = scatter(30, 60).map(function (p) {
    return { x: p.x, y: p.y, r: 15, berries: 2, regrow: 0 };
  });
  rocks = scatter(34, 52).map(function (p) {
    return { x: p.x, y: p.y, r: 16, hits: 3, size: rand(0.8, 1.2) };
  });
  patches = [];
  for (var i = 0; i < 140; i++) {
    patches.push({ x: rand(0, WORLD_W), y: rand(0, WORLD_H), r: rand(10, 42), light: rng() > 0.5 });
  }
  // Guaranteed starter resources near spawn so the first minutes teach gathering.
  trees.push({ x: player.x + 78, y: player.y - 26, r: 20, hits: 3, size: 1.1 });
  bushes.push({ x: player.x - 84, y: player.y + 42, r: 15, berries: 2, regrow: 0 });
  rocks.push({ x: player.x + 44, y: player.y + 86, r: 16, hits: 3, size: 1.0 });
}

function daylight() {
  // 1 at noon, 0 in deep night, smooth at dawn/dusk.
  var s = Math.sin((timeOfDay - 0.25) * Math.PI * 2);
  return clamp(s * 1.6 + 0.25, 0, 1);
}
function isNight() { return daylight() < 0.35; }

function addFloater(x, y, text, color) {
  floaters.push({ x: x, y: y, text: text, color: color || "#fff", life: 1.4 });
}

function nearestResource() {
  var best = null, bestD = 62;
  var groups = [
    { list: trees, kind: "tree", label: "Gather wood" },
    { list: bushes, kind: "bush", label: "Pick berries" },
    { list: rocks, kind: "rock", label: "Mine stone" }
  ];
  for (var g = 0; g < groups.length; g++) {
    for (var i = 0; i < groups[g].list.length; i++) {
      var item = groups[g].list[i];
      if (groups[g].kind === "bush" && item.berries <= 0) continue;
      var d = dist(player, item);
      if (d < bestD) { bestD = d; best = { item: item, kind: groups[g].kind, label: groups[g].label }; }
    }
  }
  return best;
}

function swing() {
  if (player.swing > 0) return;
  player.swing = 0.28;
  // Attack wolves in reach first.
  for (var i = wolves.length - 1; i >= 0; i--) {
    if (dist(player, wolves[i]) < 62) {
      wolves[i].hp -= 34;
      wolves[i].x += (wolves[i].x - player.x) * 0.25;
      wolves[i].y += (wolves[i].y - player.y) * 0.25;
      addFloater(wolves[i].x, wolves[i].y - 24, "Hit!", "#ffd76a");
      if (wolves[i].hp <= 0) {
        addFloater(wolves[i].x, wolves[i].y - 40, "Wolf driven off", "#ffe9a8");
        wolves.splice(i, 1);
      }
      return;
    }
  }
  var target = nearestResource();
  if (!target) return;
  var item = target.item;
  if (target.kind === "tree") {
    item.hits--; inventory.wood += 1;
    addFloater(item.x, item.y - 34, "+1 Wood", "#d8b36a");
    if (item.hits <= 0) trees.splice(trees.indexOf(item), 1);
  } else if (target.kind === "bush") {
    inventory.berry += item.berries;
    addFloater(item.x, item.y - 26, "+" + item.berries + " Berries", "#ff9db0");
    item.berries = 0; item.regrow = 25;
  } else if (target.kind === "rock") {
    item.hits--; inventory.stone += 1;
    addFloater(item.x, item.y - 30, "+1 Stone", "#cfd6dd");
    if (item.hits <= 0) rocks.splice(rocks.indexOf(item), 1);
  }
}

function eatBerry() {
  if (inventory.berry <= 0) { addFloater(player.x, player.y - 34, "No berries", "#ffb3b3"); return; }
  inventory.berry -= 1;
  player.hunger = clamp(player.hunger + 28, 0, 100);
  player.health = clamp(player.health + 6, 0, 100);
  addFloater(player.x, player.y - 34, "Yum +food", "#b6f0b6");
}

function buildCampfire() {
  if (inventory.wood < 5 || inventory.stone < 2) {
    addFloater(player.x, player.y - 34, "Campfire needs 5 wood + 2 stone", "#ffb3b3");
    return;
  }
  inventory.wood -= 5; inventory.stone -= 2;
  var fire = { x: player.x + player.facing * 44, y: player.y + 14, r: 16 };
  campfires.push(fire);
  addFloater(fire.x, fire.y - 34, "Campfire built", "#ffd76a");
}

function buildWall() {
  if (inventory.wood < 3) {
    addFloater(player.x, player.y - 34, "Wall needs 3 wood", "#ffb3b3");
    return;
  }
  inventory.wood -= 3;
  var wall = { x: player.x + player.facing * 46, y: player.y - 6, w: 52, h: 16, hp: 100 };
  walls.push(wall);
  addFloater(wall.x, wall.y - 26, "Wall built", "#d8b36a");
}

function spawnWolf() {
  var angle = rand(0, Math.PI * 2);
  var d = rand(340, 460);
  wolves.push({
    x: clamp(player.x + Math.cos(angle) * d, 30, WORLD_W - 30),
    y: clamp(player.y + Math.sin(angle) * d, 30, WORLD_H - 30),
    r: 15, hp: 68, speed: rand(92, 118), biteCooldown: 0, phase: rand(0, 6)
  });
}

function update(dt) {
  if (!started || gameOver || paused) return;
  elapsed += dt;
  var prev = timeOfDay;
  timeOfDay += dt / DAY_LENGTH;
  if (timeOfDay >= 1) { timeOfDay -= 1; dayCount++; }
  if (prev < 0.25 && timeOfDay >= 0.25 && dayCount > 0) { /* sunrise */ }

  // Movement
  var mx = 0, my = 0;
  if (keys["arrowleft"] || keys["a"]) mx -= 1;
  if (keys["arrowright"] || keys["d"]) mx += 1;
  if (keys["arrowup"] || keys["w"]) my -= 1;
  if (keys["arrowdown"] || keys["s"]) my += 1;
  player.moving = (mx !== 0 || my !== 0);
  if (player.moving) {
    var len = Math.sqrt(mx * mx + my * my);
    player.x = clamp(player.x + (mx / len) * player.speed * dt, 24, WORLD_W - 24);
    player.y = clamp(player.y + (my / len) * player.speed * dt, 24, WORLD_H - 24);
    if (mx !== 0) player.facing = mx > 0 ? 1 : -1;
    player.walkPhase += dt * 11;
  }
  if (player.swing > 0) player.swing -= dt;
  if (player.hurtCooldown > 0) player.hurtCooldown -= dt;

  // Survival meters
  player.hunger = clamp(player.hunger - dt * (100 / 240), 0, 100);
  if (player.hunger <= 0) player.health -= dt * 2.2;
  else if (player.hunger > 70) player.health = clamp(player.health + dt * 1.1, 0, 100);
  // Campfire warmth heals slowly nearby.
  for (var c = 0; c < campfires.length; c++) {
    if (dist(player, campfires[c]) < 90) player.health = clamp(player.health + dt * 2.4, 0, 100);
  }

  // Bushes regrow.
  for (var b = 0; b < bushes.length; b++) {
    if (bushes[b].berries <= 0) {
      bushes[b].regrow -= dt;
      if (bushes[b].regrow <= 0) bushes[b].berries = 2;
    }
  }

  // Wolves hunt at night.
  if (isNight()) {
    wolfTimer -= dt;
    if (wolfTimer <= 0 && wolves.length < 5) { spawnWolf(); wolfTimer = rand(4, 8); }
  }
  for (var i = wolves.length - 1; i >= 0; i--) {
    var w = wolves[i];
    var d = dist(w, player);
    var nearFire = false;
    for (var f = 0; f < campfires.length; f++) {
      if (dist(w, campfires[f]) < 120) nearFire = true;
    }
    var sp = nearFire ? w.speed * 0.45 : w.speed;
    if (d > 26) {
      w.x += ((player.x - w.x) / d) * sp * dt;
      w.y += ((player.y - w.y) / d) * sp * dt;
    }
    w.phase += dt * 9;
    if (w.biteCooldown > 0) w.biteCooldown -= dt;
    if (d < 34 && w.biteCooldown <= 0 && player.hurtCooldown <= 0) {
      player.health -= 9;
      player.hurtCooldown = 0.6;
      w.biteCooldown = 1.0;
      addFloater(player.x, player.y - 36, "-9 HP", "#ff8f8f");
    }
    if (!isNight() && d > 520) wolves.splice(i, 1);
  }

  // Floaters
  for (var k = floaters.length - 1; k >= 0; k--) {
    floaters[k].y -= dt * 22;
    floaters[k].life -= dt;
    if (floaters[k].life <= 0) floaters.splice(k, 1);
  }

  if (player.health <= 0) { player.health = 0; gameOver = true; }
}
`;

const jsDraw: string = String.raw`
function camera() {
  return {
    x: clamp(player.x - VIEW_W / 2, 0, WORLD_W - VIEW_W),
    y: clamp(player.y - VIEW_H / 2, 0, WORLD_H - VIEW_H)
  };
}

function drawTree(t, cam) {
  var x = t.x - cam.x, y = t.y - cam.y, s = t.size;
  ctx.fillStyle = "rgba(0,0,0,0.18)";
  ctx.beginPath(); ctx.ellipse(x, y + 16 * s, 20 * s, 6 * s, 0, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#6b4423";
  ctx.fillRect(x - 4 * s, y - 6 * s, 8 * s, 24 * s);
  ctx.fillStyle = "#2e6b34";
  ctx.beginPath();
  ctx.moveTo(x, y - 52 * s); ctx.lineTo(x - 24 * s, y - 8 * s); ctx.lineTo(x + 24 * s, y - 8 * s);
  ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#3a8542";
  ctx.beginPath();
  ctx.moveTo(x, y - 40 * s); ctx.lineTo(x - 18 * s, y - 4 * s); ctx.lineTo(x + 18 * s, y - 4 * s);
  ctx.closePath(); ctx.fill();
}

function drawBush(b, cam) {
  var x = b.x - cam.x, y = b.y - cam.y;
  ctx.fillStyle = "#356b35";
  ctx.beginPath(); ctx.arc(x - 9, y + 3, 11, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + 9, y + 3, 11, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x, y - 5, 12, 0, Math.PI * 2); ctx.fill();
  if (b.berries > 0) {
    ctx.fillStyle = "#e5486c";
    var pts = [[-8, 0], [5, -8], [9, 4], [-2, 6], [0, -2]];
    for (var i = 0; i < pts.length; i++) {
      ctx.beginPath(); ctx.arc(x + pts[i][0], y + pts[i][1], 3, 0, Math.PI * 2); ctx.fill();
    }
  }
}

function drawRock(r, cam) {
  var x = r.x - cam.x, y = r.y - cam.y, s = r.size;
  ctx.fillStyle = "#8d97a1";
  ctx.beginPath();
  ctx.moveTo(x - 16 * s, y + 10 * s); ctx.lineTo(x - 8 * s, y - 9 * s);
  ctx.lineTo(x + 6 * s, y - 13 * s); ctx.lineTo(x + 16 * s, y + 4 * s);
  ctx.lineTo(x + 10 * s, y + 11 * s); ctx.closePath(); ctx.fill();
  ctx.fillStyle = "#aab4be";
  ctx.beginPath();
  ctx.moveTo(x - 8 * s, y - 9 * s); ctx.lineTo(x + 6 * s, y - 13 * s); ctx.lineTo(x + 2 * s, y + 2 * s);
  ctx.closePath(); ctx.fill();
}

function drawWall(w, cam) {
  var x = w.x - cam.x, y = w.y - cam.y;
  ctx.fillStyle = "#7a5230";
  ctx.fillRect(x - w.w / 2, y - w.h / 2, w.w, w.h);
  ctx.fillStyle = "#96683c";
  ctx.fillRect(x - w.w / 2, y - w.h / 2, w.w, 5);
  ctx.fillStyle = "#5d3d22";
  for (var i = -2; i <= 2; i++) ctx.fillRect(x + i * 11 - 2, y - w.h / 2 - 3, 4, w.h + 6);
}

function drawCampfire(f, cam) {
  var x = f.x - cam.x, y = f.y - cam.y;
  ctx.fillStyle = "#7d858d";
  for (var i = 0; i < 7; i++) {
    var a = (i / 7) * Math.PI * 2;
    ctx.beginPath(); ctx.arc(x + Math.cos(a) * 14, y + Math.sin(a) * 7 + 4, 4, 0, Math.PI * 2); ctx.fill();
  }
  ctx.strokeStyle = "#6b4423"; ctx.lineWidth = 5; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x - 11, y + 7); ctx.lineTo(x + 11, y + 1); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x - 11, y + 1); ctx.lineTo(x + 11, y + 7); ctx.stroke();
  var flick = Math.sin(elapsed * 11 + f.x) * 2.5;
  ctx.fillStyle = "#ff8c2e";
  ctx.beginPath();
  ctx.moveTo(x, y - 20 + flick); ctx.quadraticCurveTo(x + 9, y - 4, x + 5, y + 4);
  ctx.quadraticCurveTo(x, y + 8, x - 5, y + 4); ctx.quadraticCurveTo(x - 9, y - 4, x, y - 20 + flick);
  ctx.fill();
  ctx.fillStyle = "#ffd76a";
  ctx.beginPath();
  ctx.moveTo(x, y - 11 + flick * 0.6); ctx.quadraticCurveTo(x + 5, y - 2, x, y + 4);
  ctx.quadraticCurveTo(x - 5, y - 2, x, y - 11 + flick * 0.6);
  ctx.fill();
}

function drawWolf(w, cam) {
  var x = w.x - cam.x, y = w.y - cam.y;
  var dir = player.x >= w.x ? 1 : -1;
  ctx.fillStyle = "rgba(0,0,0,0.22)";
  ctx.beginPath(); ctx.ellipse(x, y + 13, 20, 5, 0, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#4c545e"; ctx.lineWidth = 4; ctx.lineCap = "round";
  var leg = Math.sin(w.phase) * 4;
  ctx.beginPath(); ctx.moveTo(x - 10, y + 6); ctx.lineTo(x - 12, y + 14 + leg * 0.4); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 10, y + 6); ctx.lineTo(x + 12, y + 14 - leg * 0.4); ctx.stroke();
  ctx.fillStyle = "#5d6672";
  ctx.beginPath(); ctx.ellipse(x, y, 20, 10, 0, 0, Math.PI * 2); ctx.fill();
  ctx.beginPath(); ctx.arc(x + dir * 19, y - 5, 8, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#454d57";
  ctx.beginPath();
  ctx.moveTo(x + dir * 14, y - 11); ctx.lineTo(x + dir * 17, y - 19); ctx.lineTo(x + dir * 20, y - 11);
  ctx.closePath(); ctx.fill();
  ctx.strokeStyle = "#5d6672"; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(x - dir * 19, y - 3); ctx.lineTo(x - dir * 28, y - 10); ctx.stroke();
  ctx.fillStyle = "#ff4d4d";
  ctx.beginPath(); ctx.arc(x + dir * 22, y - 6, 2, 0, Math.PI * 2); ctx.fill();
  // Wolf health tick
  ctx.fillStyle = "#222"; ctx.fillRect(x - 14, y - 26, 28, 4);
  ctx.fillStyle = "#c0392b"; ctx.fillRect(x - 14, y - 26, 28 * clamp(w.hp / 68, 0, 1), 4);
}

function drawPlayer(cam) {
  var x = player.x - cam.x, y = player.y - cam.y;
  var bob = player.moving ? Math.sin(player.walkPhase) * 2 : 0;
  ctx.fillStyle = "rgba(0,0,0,0.25)";
  ctx.beginPath(); ctx.ellipse(x, y + 17, 15, 5, 0, 0, Math.PI * 2); ctx.fill();
  // Legs
  ctx.strokeStyle = "#3a4a6b"; ctx.lineWidth = 6; ctx.lineCap = "round";
  var step = player.moving ? Math.sin(player.walkPhase) * 5 : 0;
  ctx.beginPath(); ctx.moveTo(x - 5, y + 6); ctx.lineTo(x - 5 + step, y + 16); ctx.stroke();
  ctx.beginPath(); ctx.moveTo(x + 5, y + 6); ctx.lineTo(x + 5 - step, y + 16); ctx.stroke();
  // Body
  ctx.fillStyle = player.hurtCooldown > 0.35 ? "#c65b5b" : "#2e7d6b";
  ctx.beginPath(); ctx.ellipse(x, y - 2 + bob * 0.3, 11, 13, 0, 0, Math.PI * 2); ctx.fill();
  // Head
  ctx.fillStyle = "#f2c79b";
  ctx.beginPath(); ctx.arc(x, y - 20 + bob * 0.3, 9, 0, Math.PI * 2); ctx.fill();
  ctx.fillStyle = "#5b3a1e";
  ctx.beginPath(); ctx.arc(x, y - 24 + bob * 0.3, 9, Math.PI, Math.PI * 2); ctx.fill();
  // Axe arm
  var swingA = player.swing > 0 ? (0.28 - player.swing) / 0.28 : 0;
  var armA = -0.4 + swingA * 1.5;
  var hx = x + player.facing * (12 + Math.cos(armA) * 8);
  var hy = y - 4 + Math.sin(armA) * 10;
  ctx.strokeStyle = "#f2c79b"; ctx.lineWidth = 5;
  ctx.beginPath(); ctx.moveTo(x + player.facing * 8, y - 6); ctx.lineTo(hx, hy); ctx.stroke();
  ctx.strokeStyle = "#8a5a33"; ctx.lineWidth = 4;
  ctx.beginPath(); ctx.moveTo(hx, hy); ctx.lineTo(hx + player.facing * 10, hy - 8); ctx.stroke();
  ctx.fillStyle = "#b9c2cb";
  ctx.beginPath();
  ctx.moveTo(hx + player.facing * 8, hy - 13); ctx.lineTo(hx + player.facing * 16, hy - 7);
  ctx.lineTo(hx + player.facing * 9, hy - 3); ctx.closePath(); ctx.fill();
}

function drawBar(x, y, w, value, color, label) {
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(x - 2, y - 2, w + 4, 18);
  ctx.fillStyle = "#333"; ctx.fillRect(x, y, w, 14);
  ctx.fillStyle = color; ctx.fillRect(x, y, w * clamp(value / 100, 0, 1), 14);
  ctx.fillStyle = "#fff"; ctx.font = "bold 11px system-ui, sans-serif";
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText(label + " " + Math.round(value), x + 6, y + 7);
}

function drawHUD() {
  drawBar(14, 12, 180, player.health, "#d94f4f", "Health");
  drawBar(14, 36, 180, player.hunger, "#e0a32e", "Hunger");
  // Inventory panel
  ctx.fillStyle = "rgba(0,0,0,0.55)";
  ctx.fillRect(14, 62, 208, 78);
  ctx.fillStyle = "#fff"; ctx.font = "bold 12px system-ui, sans-serif";
  ctx.textAlign = "left"; ctx.textBaseline = "middle";
  ctx.fillText("Inventory", 22, 76);
  ctx.font = "12px system-ui, sans-serif";
  ctx.fillText("Wood: " + inventory.wood, 22, 96);
  ctx.fillText("Berries: " + inventory.berry + "  (Q eat)", 22, 114);
  ctx.fillText("Stone: " + inventory.stone, 22, 132);
  ctx.fillStyle = "#ffd76a";
  ctx.fillText("B/1 Campfire (5W+2S)   V/2 Wall (3W)", 230, 76);
  // Day / time
  var label = isNight() ? "Night" : (daylight() > 0.75 ? "Day" : "Dusk/Dawn");
  ctx.fillStyle = "rgba(0,0,0,0.55)"; ctx.fillRect(VIEW_W - 176, 10, 162, 44);
  ctx.fillStyle = "#fff"; ctx.font = "bold 13px system-ui, sans-serif";
  ctx.fillText("Day " + dayCount + " - " + label, VIEW_W - 166, 24);
  ctx.fillStyle = "#ffd76a"; ctx.beginPath();
  var sunX = VIEW_W - 166 + timeOfDay * 140;
  ctx.arc(sunX, 44, 5, 0, Math.PI * 2); ctx.fill();
  ctx.strokeStyle = "#888"; ctx.lineWidth = 1;
  ctx.beginPath(); ctx.moveTo(VIEW_W - 166, 44); ctx.lineTo(VIEW_W - 26, 44); ctx.stroke();
  // Context prompt
  var target = nearestResource();
  if (target && started && !gameOver) {
    ctx.fillStyle = "rgba(0,0,0,0.6)"; ctx.fillRect(VIEW_W / 2 - 110, VIEW_H - 44, 220, 28);
    ctx.fillStyle = "#fff"; ctx.font = "bold 13px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("E / Click: " + target.label, VIEW_W / 2, VIEW_H - 30);
    ctx.textAlign = "left";
  }
  if (isNight()) {
    ctx.fillStyle = "rgba(255,90,90,0.9)"; ctx.font = "bold 12px system-ui, sans-serif";
    ctx.fillText("Wolves hunt at night - stay near fire!", 230, 96);
  }
}

function draw() {
  var cam = camera();
  var light = daylight();
  ctx.fillStyle = "#477f3d";
  ctx.fillRect(0, 0, VIEW_W, VIEW_H);
  for (var i = 0; i < patches.length; i++) {
    var p = patches[i];
    var px = p.x - cam.x, py = p.y - cam.y;
    if (px < -60 || py < -60 || px > VIEW_W + 60 || py > VIEW_H + 60) continue;
    ctx.fillStyle = p.light ? "rgba(255,255,220,0.06)" : "rgba(0,40,0,0.08)";
    ctx.beginPath(); ctx.ellipse(px, py, p.r, p.r * 0.55, 0, 0, Math.PI * 2); ctx.fill();
  }
  var sorted = [];
  trees.forEach(function (t) { sorted.push({ y: t.y, fn: function () { drawTree(t, cam); } }); });
  bushes.forEach(function (b) { sorted.push({ y: b.y, fn: function () { drawBush(b, cam); } }); });
  rocks.forEach(function (r) { sorted.push({ y: r.y, fn: function () { drawRock(r, cam); } }); });
  walls.forEach(function (w) { sorted.push({ y: w.y, fn: function () { drawWall(w, cam); } }); });
  campfires.forEach(function (f) { sorted.push({ y: f.y, fn: function () { drawCampfire(f, cam); } }); });
  wolves.forEach(function (w) { sorted.push({ y: w.y, fn: function () { drawWolf(w, cam); } }); });
  sorted.push({ y: player.y, fn: function () { drawPlayer(cam); } });
  sorted.sort(function (a, b) { return a.y - b.y; });
  sorted.forEach(function (s) { s.fn(); });

  // Night darkness with warm light pools.
  var dark = (1 - light) * 0.62;
  if (dark > 0.02) {
    ctx.fillStyle = "rgba(6,10,38," + dark.toFixed(3) + ")";
    ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.globalCompositeOperation = "lighter";
    function glow(x, y, r, strength) {
      var g = ctx.createRadialGradient(x, y, 4, x, y, r);
      g.addColorStop(0, "rgba(255,190,90," + strength + ")");
      g.addColorStop(1, "rgba(255,190,90,0)");
      ctx.fillStyle = g;
      ctx.beginPath(); ctx.arc(x, y, r, 0, Math.PI * 2); ctx.fill();
    }
    glow(player.x - cam.x, player.y - cam.y, 130, 0.20);
    campfires.forEach(function (f) { glow(f.x - cam.x, f.y - cam.y, 210, 0.34); });
    ctx.globalCompositeOperation = "source-over";
  }

  for (var k = 0; k < floaters.length; k++) {
    var fl = floaters[k];
    ctx.globalAlpha = clamp(fl.life, 0, 1);
    ctx.fillStyle = fl.color; ctx.font = "bold 13px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText(fl.text, fl.x - cam.x, fl.y - cam.y);
    ctx.globalAlpha = 1; ctx.textAlign = "left";
  }

  drawHUD();

  if (!started) {
    ctx.fillStyle = "rgba(8,14,10,0.78)"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = "#ffd76a"; ctx.font = "bold 40px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("Emberfall Survival", VIEW_W / 2, 150);
    ctx.fillStyle = "#e8f0e8"; ctx.font = "16px system-ui, sans-serif";
    ctx.fillText("Gather wood, berries and stone. Build a campfire before dark.", VIEW_W / 2, 196);
    ctx.fillText("Eat berries to keep hunger up. Wolves hunt at night.", VIEW_W / 2, 222);
    ctx.fillText("Move WASD/arrows - Gather E/click - Eat Q - Campfire B - Wall V", VIEW_W / 2, 258);
    ctx.fillStyle = "#b6f0b6"; ctx.font = "bold 19px system-ui, sans-serif";
    ctx.fillText("Click or press Enter to start", VIEW_W / 2, 312);
    ctx.textAlign = "left";
  }
  if (paused && started && !gameOver) {
    ctx.fillStyle = "rgba(0,0,0,0.5)"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = "#fff"; ctx.font = "bold 30px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("Paused - press P to resume", VIEW_W / 2, VIEW_H / 2);
    ctx.textAlign = "left";
  }
  if (gameOver) {
    ctx.fillStyle = "rgba(20,6,6,0.8)"; ctx.fillRect(0, 0, VIEW_W, VIEW_H);
    ctx.fillStyle = "#ff8f8f"; ctx.font = "bold 38px system-ui, sans-serif"; ctx.textAlign = "center";
    ctx.fillText("You did not survive", VIEW_W / 2, 190);
    ctx.fillStyle = "#fff"; ctx.font = "17px system-ui, sans-serif";
    ctx.fillText("Days survived: " + dayCount, VIEW_W / 2, 232);
    ctx.fillStyle = "#b6f0b6"; ctx.font = "bold 18px system-ui, sans-serif";
    ctx.fillText("Click or press R to restart", VIEW_W / 2, 282);
    ctx.textAlign = "left";
  }
}

function reset() {
  player.x = WORLD_W / 2; player.y = WORLD_H / 2;
  player.health = 100; player.hunger = 100; player.swing = 0;
  inventory = { wood: 0, berry: 0, stone: 0 };
  campfires = []; walls = []; wolves = []; floaters = [];
  timeOfDay = 0.32; dayCount = 1; elapsed = 0; wolfTimer = 0;
  gameOver = false; paused = false;
  buildWorld();
}

function setupShot(mode) {
  started = true;
  if (mode === "day") {
    timeOfDay = 0.42; inventory = { wood: 4, berry: 3, stone: 2 };
    player.health = 96; player.hunger = 78;
  } else if (mode === "night") {
    timeOfDay = 0.95; inventory = { wood: 6, berry: 2, stone: 3 };
    player.health = 82; player.hunger = 61;
    wolves.push({ x: player.x + 150, y: player.y - 40, r: 15, hp: 68, speed: 100, biteCooldown: 0, phase: 1 });
    wolves.push({ x: player.x - 190, y: player.y + 70, r: 15, hp: 68, speed: 100, biteCooldown: 0, phase: 3 });
  } else if (mode === "campfire") {
    timeOfDay = 0.82; inventory = { wood: 7, berry: 2, stone: 3 };
    player.health = 90; player.hunger = 70;
    campfires.push({ x: player.x + 52, y: player.y + 18, r: 16 });
    walls.push({ x: player.x - 70, y: player.y - 8, w: 52, h: 16, hp: 100 });
    walls.push({ x: player.x - 70, y: player.y + 44, w: 52, h: 16, hp: 100 });
    wolves.push({ x: player.x + 230, y: player.y - 90, r: 15, hp: 68, speed: 100, biteCooldown: 0, phase: 2 });
  } else if (mode === "threat") {
    timeOfDay = 0.97; inventory = { wood: 5, berry: 1, stone: 2 };
    player.health = 67; player.hunger = 46; player.swing = 0.18;
    campfires.push({ x: player.x - 90, y: player.y + 30, r: 16 });
    wolves.push({ x: player.x + 74, y: player.y - 18, r: 15, hp: 40, speed: 110, biteCooldown: 0, phase: 0.5 });
    wolves.push({ x: player.x + 170, y: player.y + 60, r: 15, hp: 68, speed: 100, biteCooldown: 0, phase: 4 });
  }
  elapsed = 12;
}

function frame(ts) {
  var dt = Math.min(0.05, (ts - lastTime) / 1000 || 0.016);
  lastTime = ts;
  update(dt);
  draw();
  requestAnimationFrame(frame);
}

window.addEventListener("keydown", function (e) {
  var k = e.key.toLowerCase();
  keys[k] = true;
  if (["arrowup", "arrowdown", "arrowleft", "arrowright", " "].indexOf(k) >= 0) e.preventDefault();
  if (!started && (k === "enter" || k === " ")) started = true;
  else if (gameOver && k === "r") { reset(); started = true; }
  else if (started && !gameOver) {
    if (k === "e" || k === " ") swing();
    if (k === "q") eatBerry();
    if (k === "b" || k === "1") buildCampfire();
    if (k === "v" || k === "2") buildWall();
    if (k === "p") paused = !paused;
  }
});
window.addEventListener("keyup", function (e) { keys[e.key.toLowerCase()] = false; });
canvas.addEventListener("mousemove", function (e) {
  var rect = canvas.getBoundingClientRect();
  mouse.x = (e.clientX - rect.left) * (VIEW_W / rect.width);
  mouse.y = (e.clientY - rect.top) * (VIEW_H / rect.height);
});
canvas.addEventListener("mousedown", function () {
  if (!started) { started = true; return; }
  if (gameOver) { reset(); started = true; return; }
  var cam = camera();
  player.facing = (mouse.x + cam.x) >= player.x ? 1 : -1;
  swing();
});

buildWorld();
var shot = new URLSearchParams(window.location.search).get("shot");
if (shot) setupShot(shot);
requestAnimationFrame(frame);
`;

mkdirSync(gameDir, { recursive: true });
writeFileSync(join(gameDir, "index.html"), html);
writeFileSync(join(gameDir, "style.css"), css);
writeFileSync(join(gameDir, "game.js"), js + jsDraw);
console.log(buildBanner());
console.log("Wrote game/index.html, game/style.css, game/game.js for " + GAME_NAME + ".");
