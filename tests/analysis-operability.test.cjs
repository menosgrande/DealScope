'use strict';

/* Analysis-side operability/stability boundary tests (state.js + cache.js, no DOM).
 * Run from the repository root: node tests/analysis-operability.test.cjs
 */
const assert = require('node:assert/strict');
const S = require('../state.js');
const C = require('../cache.js');

function card(code) {
  const ranks = '23456789TJQKA';
  const suits = { s: 0, h: 1, d: 2, c: 3 };
  return ranks.indexOf(code[0].toUpperCase()) * 4 + suits[code[1].toLowerCase()];
}

// --- URL decode: duplicate cards must be rejected, not silently rewritten ---
{
  assert.equal(S.decode('#AsAh-AsKd'), null, 'same card in two hands must be rejected');
  assert.equal(S.decode('#AsAh-KdQc/As7d3s'), null, 'board card duplicating a hand card must be rejected');
  assert.equal(S.decode('#AsAh-KdQc/7d7d3s'), null, 'duplicate board card must be rejected');
  assert.equal(S.decode('#AsAs-??'), null, 'duplicate card inside one hand must be rejected');
  console.log('PASS: decode rejects duplicate cards');
}

// --- URL decode: street gaps must be rejected; partial flop alone is a valid intermediate state ---
{
  assert.equal(S.decode('#AsAh-KdQc//7s'), null, 'turn without a flop must be rejected');
  assert.equal(S.decode('#AsAh-KdQc/Kh7d3s//2h'), null, 'river without a turn must be rejected');
  assert.equal(S.decode('#AsAh-KdQc/Kh/7s'), null, 'turn with a partial flop must be rejected');
  const partial = S.decode('#AsAh-KdQc/Kh');
  assert(partial && partial.board[0] === card('Kh') && partial.board[1] === -1,
    'a partial flop on its own stays valid (it is a real intermediate input state)');
  console.log('PASS: decode street-gap rules');
}

// --- URL round-trip: encode -> decode -> encode is stable for representative states ---
{
  const states = [
    { mode: 'known', n: 2, opp: 1, players: [[card('As'), card('Ah')], [card('Kd'), card('Qc')], [-1, -1], [-1, -1]], board: [-1, -1, -1, -1, -1] },
    { mode: 'known', n: 4, opp: 1, players: [[card('As'), card('Ah')], [card('Kd'), card('Qc')], [card('Js'), card('Th')], [card('9s'), card('8h')]], board: [card('2c'), card('7d'), card('9h'), card('Tc'), card('3s')] },
    { mode: 'known', n: 3, opp: 1, players: [[card('As'), -1], [-1, -1], [card('Js'), card('Th')], [-1, -1]], board: [card('2c'), -1, -1, -1, -1] },
    { mode: 'random', n: 2, opp: 3, players: [[card('As'), card('Ah')], [-1, -1], [-1, -1], [-1, -1]], board: [card('2c'), card('7d'), card('9h'), -1, -1] },
    { mode: 'random', n: 2, opp: 1, players: [[-1, -1], [-1, -1], [-1, -1], [-1, -1]], board: [-1, -1, -1, -1, -1] },
  ];
  for (const s of states) {
    const hash = S.encode(s);
    const back = S.decode(hash);
    assert(back, 'encoded state must decode: ' + hash);
    assert.equal(S.encode(back), hash, 'round-trip must be stable: ' + hash);
  }
  console.log('PASS: URL round-trip stability');
}

// --- Cache: size is bounded; oldest entries are evicted first ---
{
  C.clear();
  for (let i = 0; i < 250; i++) C.set('k' + i, { equity: [i] });
  const st = C.stats();
  assert(st.size <= 200, 'cache size must stay bounded (got ' + st.size + ')');
  assert.equal(C.get('k0'), null, 'oldest entry must be evicted first');
  assert(C.get('k249'), 'newest entry must survive');
  C.clear();
  console.log('PASS: cache size bound with FIFO eviction');
}

// --- Street redraw: the redraw deck includes the street's current cards ---
{
  // A redraw is a fresh draw from the remaining deck; the cards currently on
  // the target street are part of that deck (same semantics as shuffleBoard).
  // With the old implementation the current turn card could never reappear.
  const players = [[card('As'), card('Ah')], [card('Kd'), card('Qc')], [-1, -1], [-1, -1]];
  const board = [card('2c'), card('7d'), card('9h'), card('Tc'), -1];
  let seed = 123456789;
  const rnd = () => { seed ^= seed << 13; seed ^= seed >>> 17; seed ^= seed << 5; seed >>>= 0; return seed / 4294967296; };
  let seen = 0;
  for (let i = 0; i < 500; i++) {
    const r = S.shuffleBoardStreet(players, board, 1, rnd);
    if (r.board[3] === card('Tc')) seen++;
    const all = [...r.board.filter((c) => c >= 0), ...players.flat().filter((c) => c >= 0)];
    assert.equal(new Set(all).size, all.length, 'redraw must never duplicate a card');
  }
  assert(seen > 0, 'current turn card must be drawable again (deck must include target street cards)');
  console.log('PASS: street redraw deck includes current street cards');
}

console.log('PASS: analysis operability suite');
