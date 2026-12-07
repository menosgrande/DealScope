'use strict';

/* Phase B deterministic lifecycle tests for the CURRENT mini-game page.
 * Covers: actor progression matrix, forced all-in runout, stale CPU
 * callbacks, tournament completion, malformed settlement, lifecycle
 * idempotency, showdown-only opponent reveal, imported heads-up blinds.
 * Run from the repository root: node tests/phase-b-lifecycle.test.cjs
 */
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const root = path.resolve(__dirname, '..');
const sources = {
  engine: fs.readFileSync(path.join(root, 'engine.js'), 'utf8'),
  rules: fs.readFileSync(path.join(root, 'minigame/rules.js'), 'utf8'),
  pots: fs.readFileSync(path.join(root, 'minigame/pots.js'), 'utf8'),
  game: fs.readFileSync(path.join(root, 'minigame/minigame.js'), 'utf8'),
};
const Pots = require('../minigame/pots.js');

class MockElement {
  constructor(id) {
    this.id = id;
    this.value = '';
    this.textContent = '';
    this.innerHTML = '';
    this.hidden = false;
    this.disabled = false;
    this.style = {};
    this.dataset = {};
    this.handlers = {};
    this.classList = { toggle() {}, add() {}, remove() {} };
  }
  addEventListener(name, callback) { this.handlers[name] = callback; }
}

function boot() {
  const elements = Object.create(null);
  const storage = Object.create(null);
  const timers = [];
  const document = {
    getElementById(id) { return elements[id] || (elements[id] = new MockElement(id)); },
    querySelectorAll() { return []; },
  };
  const sessionStorage = {
    getItem(key) { return storage[key] || null; },
    setItem(key, value) { storage[key] = String(value); },
    removeItem(key) { delete storage[key]; },
  };
  const context = vm.createContext({
    document, sessionStorage, location: { href: '' },
    confirm: () => true,
    setTimeout: callback => { timers.push(callback); return timers.length; },
    clearTimeout() {},
  });
  context.window = context;
  new vm.Script(sources.engine, { filename: 'engine.js' }).runInContext(context);
  new vm.Script(sources.rules, { filename: 'minigame/rules.js' }).runInContext(context);
  new vm.Script(sources.pots, { filename: 'minigame/pots.js' }).runInContext(context);
  context.DealMiniGameEV = { renderMarkup: () => '', handLabel: () => 'テスト用ハンド' };
  context.DealMiniGameBetSizing = { definitions: () => [], target: () => 0 };
  const instrumented = sources.game.replace(
    /\}\)\(\);\s*$/,
    'window.__test={A,act,advance,resetHand,restart,nextHand,showdown,foldWin,legalActions,startImported,setSeed:function(value){seed=value>>>0}};})();'
  );
  assert.notEqual(instrumented, sources.game, 'current game instrumentation anchor exists');
  new vm.Script(instrumented, { filename: 'minigame/minigame.js' }).runInContext(context);
  return { api: context.__test, elements, timers };
}

function importedPayload(board, n = 2) {
  return {
    version: 1,
    snapshot: {
      mode: 'known', n, opp: 1,
      players: [[0, 4], [8, 12], [32, 36], [40, 48]],
      board,
    },
    settings: { stack: 1000, smallBlind: 100, bigBlind: 200, startPot: 1000 },
  };
}

function chips(A) {
  return A.players.reduce((sum, p) => sum + (p.stack || 0), 0) + A.pot;
}

/* ---------- 1. Actor progression matrix ---------- */
{
  const { api } = boot();
  api.restart();
  const A = api.A;
  // 4-handed preflop: dealer 0, SB 1, BB 2, first actor UTG 3.
  assert.equal(A.dealer, 0);
  assert.deepEqual([...A.roundBet], [0, 100, 200, 0]);
  assert.equal(A.currentBet, 200);
  assert.equal(A.actor, 3, 'UTG acts first preflop');
  assert.equal(api.act(3, 'call'), true); api.advance();
  assert.equal(A.actor, 0);
  assert.equal(api.act(0, 'call'), true); api.advance();
  assert.equal(A.actor, 1);
  assert.equal(api.act(1, 'call'), true); api.advance();
  // BB option: the round must not complete before the BB acts.
  assert.equal(A.actor, 2, 'BB gets the option after limps');
  assert.equal(A.street, 'preflop');
  assert.equal(A.board.length, 0);
  assert.equal(api.act(2, 'check'), true); api.advance();
  assert.equal(A.street, 'flop');
  assert.equal(A.board.length, 3);
  assert.equal(A.actor, 1, 'SB acts first postflop');
  console.log('PASS: actor progression 4-handed (UTG first, BB option, SB first postflop)');
}

{
  // Imported heads-up preflop: dealer is SB and acts first; BB first postflop.
  const { api } = boot();
  api.startImported(importedPayload([-1, -1, -1, -1, -1], 2));
  const A = api.A;
  assert.equal(A.dealer, 1);
  assert.equal(A.roundBet[1], 100, 'heads-up dealer posts the small blind');
  assert.equal(A.roundBet[0], 200, 'heads-up non-dealer posts the big blind');
  assert.equal(A.actor, 1, 'heads-up SB/button acts first preflop');
  assert.equal(api.act(1, 'call'), true); api.advance();
  assert.equal(A.actor, 0);
  assert.equal(api.act(0, 'check'), true); api.advance();
  assert.equal(A.street, 'flop');
  assert.equal(A.actor, 0, 'heads-up BB acts first postflop');
  console.log('PASS: imported heads-up blinds and actor order');
}

{
  // Short all-in raise: prior actors must act again, may call/fold,
  // and may not re-raise by any route (including the all-in action).
  const { api } = boot();
  api.startImported(importedPayload([]));
  const A = api.A;
  A.players.forEach((p, i) => {
    p.stack = i === 2 ? 600 : 19000;
    p.contrib = 0; p.fold = false; p.out = false; p.allin = false;
    p.hand = [[44, 45], [48, 49], [32, 36], [8, 12]][i];
  });
  A.street = 'preflop';
  A.currentBet = 1000;
  A.lastRaise = 400;
  A.roundBet = [1000, 1000, 600, 1000];
  A.players.forEach((p, i) => { p.contrib = A.roundBet[i]; if (i !== 2) p.stack -= A.roundBet[i]; });
  A.pot = A.roundBet.reduce((sum, n) => sum + n, 0);
  A.acted = [true, true, false, true];
  A.raiseLocked = [false, false, false, false];
  A.handOver = false; A.finished = false; A.awaiting = false;
  assert.equal(api.act(2, 'allin'), true, 'short all-in raise executes');
  assert.equal(A.currentBet, 1200);
  assert.equal(A.raiseLocked[0], true);
  const legal = api.legalActions(A.players[0]);
  assert.equal(legal.call, true, 'prior actor may call the short raise');
  assert.equal(legal.raise, false, 'prior actor may not re-raise after an incomplete raise');
  assert.equal(legal.allin, false, 'prior actor may not bypass the lock with an all-in raise');
  assert.equal(api.act(0, 'allin'), false, 'locked all-in raise is rejected');
  assert.equal(api.act(0, 'call'), true, 'locked prior actor can still call');
  console.log('PASS: short all-in raise locks re-raising on every route');
}

/* ---------- 2. Forced all-in runout ---------- */
{
  const { api } = boot();
  api.restart();
  const A = api.A;
  A.players.forEach((p, i) => {
    p.hand = [[48, 49], [44, 45], [40, 41], [8, 12]][i];
    p.fold = false; p.out = false; p.allin = false;
  });
  A.players[0].stack = 1000;
  A.players[1].stack = 1900;
  A.players[2].stack = 2800;
  A.players[3].stack = 20000;
  A.roundBet = [0, 100, 200, 0];
  A.players.forEach((p, i) => { p.contrib = A.roundBet[i]; });
  A.pot = 300;
  A.currentBet = 200;
  A.lastRaise = 200;
  A.acted = [false, false, false, false];
  A.raiseLocked = [false, false, false, false];
  A.board = []; A.street = 'preflop'; A.handOver = false; A.finished = false;
  const total = chips(A);
  assert.equal(total, 26000);
  assert.equal(api.act(3, 'allin'), true);
  assert.equal(api.act(0, 'call'), true);
  assert.equal(api.act(1, 'call'), true);
  assert.equal(api.act(2, 'call'), true);
  api.advance();
  assert.equal(A.board.length, 5, 'all-in runout deals the full board');
  assert.equal(A.handOver, true, 'all-in runout reaches settlement');
  assert.equal(A.pot, 0);
  assert.equal(chips(A), total, 'all-in runout conserves chips');
  assert.equal(A.awards.reduce((sum, a) => sum + a.amount, 0), total,
    'main pot, side pots, and unmatched refund are all paid');
  console.log('PASS: forced preflop all-in runout with side pots');
}

/* ---------- 3. Stale CPU callback ---------- */
{
  const { api, timers } = boot();
  api.restart();
  const stale = timers[timers.length - 1];
  api.restart();
  const fresh = timers[timers.length - 1];
  const A = api.A;
  assert.equal(A.history.length, 0);
  stale();
  assert.equal(A.history.length, 0, 'stale CPU callback must not act in the new hand');
  assert.deepEqual([...A.roundBet], [0, 100, 200, 0], 'stale callback leaves blinds untouched');
  assert.equal(A.actor, 3, 'new hand actor is unchanged by the stale callback');
  fresh();
  assert.equal(A.history.length, 1, 'fresh CPU callback acts exactly once');
  console.log('PASS: stale CPU callback is inert after restart');
}

/* ---------- 4. Tournament completion ---------- */
{
  const { api } = boot();
  api.restart();
  const A = api.A;
  A.players.forEach((p, i) => { p.stack = i === 0 ? 5000 : 0; });
  A.handOver = true;
  api.nextHand();
  assert.equal(A.finished, true, 'tournament finishes with one stack left');
  assert.match(A.message, /優勝/);
  const message = A.message;
  api.nextHand();
  assert.equal(A.message, message, 'nextHand after finish is a no-op');
  console.log('PASS: tournament completion and finish idempotency');
}

{
  // Hero busts with two CPUs alive: tournament continues CPU-only.
  const { api } = boot();
  api.restart();
  const A = api.A;
  A.players.forEach((p, i) => { p.stack = [0, 5000, 6000, 0][i]; });
  A.handOver = true;
  api.nextHand();
  assert.equal(A.finished, false);
  assert.equal(A.players[0].out, true, 'busted hero is marked out');
  assert.notEqual(A.actor, 0, 'CPU-only play does not wait for the hero');
  console.log('PASS: hero bust continues as CPU-only tournament');
}

/* ---------- 5. Malformed settlement ---------- */
{
  const players = [
    { seat: 0, contrib: 100, fold: false, out: false },
    { seat: 1, contrib: 100, fold: false, out: false },
  ];
  const missing = Pots.settle(players, [{ p: players[0], s: 50 }]);
  assert.equal(missing.distributed, missing.contributed,
    'a missing score must not make chips disappear');
  const empty = Pots.settle(players, []);
  assert.equal(empty.distributed, empty.contributed,
    'empty scores still distribute the pot');
  assert.deepEqual([...empty.awards].map(a => a.amount).sort((a, b) => a - b), [100, 100]);
  console.log('PASS: malformed settlement conserves chips');
}

/* ---------- 6. Lifecycle idempotency ---------- */
{
  const { api } = boot();
  api.startImported(importedPayload([16, 20, 24, 40, 44]));
  const A = api.A;
  A.players.forEach((p, i) => {
    p.stack = 900; p.contrib = i < 2 ? 100 : 0;
    p.fold = false; p.out = i >= 2; p.allin = false;
  });
  A.board = [16, 20, 24, 40, 44];
  A.street = 'river'; A.basePot = 1000; A.pot = 1200;
  A.handOver = false; A.finished = false;
  api.showdown();
  const afterFirst = chips(A);
  assert.equal(A.awards.reduce((sum, a) => sum + a.amount, 0), 1200);
  api.showdown();
  assert.equal(chips(A), afterFirst, 'second showdown must not pay the pot twice');
  console.log('PASS: showdown is idempotent');
}

{
  const { api } = boot();
  api.startImported(importedPayload([16, 20, 24, 40, 44]));
  const A = api.A;
  A.players.forEach((p, i) => {
    p.stack = 900; p.contrib = i === 0 ? 100 : 0;
    p.fold = i === 1; p.out = i >= 2; p.allin = false;
  });
  A.pot = 1100; A.handOver = false; A.finished = false;
  assert.equal(api.foldWin(), true);
  const afterFirst = chips(A);
  assert.equal(api.foldWin(), false, 'second foldWin is rejected');
  assert.equal(chips(A), afterFirst, 'second foldWin pays nothing');
  console.log('PASS: foldWin is idempotent');
}

/* ---------- 7. Showdown-only opponent reveal ---------- */
{
  const { api, elements } = boot();
  api.restart();
  const A = api.A;
  A.players[0].fold = true;
  A.players[2].fold = true;
  A.players[3].fold = true;
  A.pot = 500;
  assert.equal(api.foldWin(), true);
  const html = elements.players.innerHTML;
  const faceUp = (html.match(/class="card /g) || []).length;
  assert.equal(faceUp, 2, 'fold-win winner cards stay face down (only hero cards show)');
  assert.ok(html.includes('data-seat="1"'), 'player sections carry data-seat');
  console.log('PASS: opponent cards are not revealed on a fold win');
}

{
  const { api, elements } = boot();
  api.startImported(importedPayload([16, 20, 24, 40, 44], 3));
  const A = api.A;
  A.players.forEach((p, i) => {
    p.stack = 900; p.contrib = 100;
    p.fold = i === 2; p.out = i >= 3; p.allin = false;
  });
  A.board = [16, 20, 24, 40, 44];
  A.street = 'river'; A.basePot = 0; A.pot = 300;
  A.handOver = false; A.finished = false;
  api.showdown();
  const html = elements.players.innerHTML;
  const faceUp = (html.match(/class="card /g) || []).length;
  assert.equal(faceUp, 4, 'showdown reveals hero + live opponent cards only');
  const madeCount = (html.match(/class="made"/g) || []).length;
  assert.equal(madeCount, 2, 'folded opponent made-hand text is not shown');
  console.log('PASS: showdown reveals live hands only, folded hands stay hidden');
}

console.log('PASS: Phase B lifecycle suite');
