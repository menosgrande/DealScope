'use strict';

/* Core equity/state/cache boundary tests.
 * Run from the repository root: node tests/core-equity-edges.test.cjs
 */
const assert = require('node:assert/strict');
const E = require('../engine.js');
const S = require('../state.js');
const C = require('../cache.js');

function card(code) {
  const ranks = '23456789TJQKA';
  const suits = { s: 0, h: 1, d: 2, c: 3 };
  return ranks.indexOf(code[0].toUpperCase()) * 4 + suits[code[1].toLowerCase()];
}
function hand(s) { return s.split(/\s+/).map(card); }

// Five-way tie on a board royal flush: every player gets exactly 20%.
{
  const board = hand('As Ks Qs Js Ts');
  const hands = [hand('2c 3d'), hand('4h 5d'), hand('6c 7d'), hand('8h 9d'), hand('2h 3c')];
  const r = E.exactSync(hands, board);
  assert.equal(r.total, 1);
  assert.deepEqual(r.equity, [20, 20, 20, 20, 20],
    'five-way split must divide equity five ways');
  console.log('PASS: exact five-way tie split');
}

// Evaluator: two trips make a full house with the higher trips on top.
{
  const aaaKkk = E.evaluate(hand('As Ah Ad Kc Kh Kd Qs'));
  const kkkAaa = E.evaluate(hand('Ks Kh Kd Ac Ah Qs Js'));
  assert.equal(aaaKkk >>> 20, 6);
  assert(aaaKkk > kkkAaa, 'aces full of kings beats kings full of aces');
  const flushA = E.evaluate(hand('As Ks 9s 5s 2s Qd 3c'));
  const flushB = E.evaluate(hand('Ah Qh 9h 5h 2h Kd 3c'));
  assert(flushA > flushB, 'flush tiebreak uses the top five suited ranks');
  console.log('PASS: evaluator full-house and flush tiebreaks');
}

// Monte Carlo vs random: category shares sum to 100, equity shares sum to equity.
{
  const r = E.monteCarloVsRandom(hand('As Ah'), hand('2c 7d 9h'), 4000, { opponents: 4, seed: 777 });
  assert(r.equity[0] >= 0 && r.equity[0] <= 100);
  const catSum = r.cats[0].reduce((a, b) => a + b, 0);
  assert(Math.abs(catSum - 100) < 1e-9, 'hero category shares sum to 100');
  const eqSum = r.catEquity[0].reduce((a, b) => a + b, 0);
  assert(Math.abs(eqSum - r.equity[0]) < 1e-9, 'hero category equity sums to total equity');
  const oppCatSum = r.cats[1].reduce((a, b) => a + b, 0);
  assert(Math.abs(oppCatSum - 100) < 1e-9, 'per-opponent category shares sum to 100');
  console.log('PASS: Monte Carlo vs random conservation (4 opponents)');
}

// Exact vs random on the river enumerates every opponent combination once.
{
  const r = (() => {
    const g = E.exactVsRandomGen(hand('As Ah'), hand('2c 7d 9h Tc 3s'));
    for (;;) { const x = g.next(); if (x.done) return x.value; }
  })();
  assert.equal(r.total, 990);
  assert(r.equity[0] > 50, 'AA on a dry river beats a random hand more often than not');
  console.log('PASS: exact vs random river enumeration');
}

// Canonical keys distinguish calculation mode and opponent count.
{
  const base = { players: [hand('As Ah')], board: hand('2c 7d 9h'), deadCards: [] };
  const exact1 = S.canonicalKey(S.buildCanonicalState({ ...base, calculationMode: 'exact', opponentCount: 1 }));
  const exact2 = S.canonicalKey(S.buildCanonicalState({ ...base, calculationMode: 'exact', opponentCount: 2 }));
  const mc1 = S.canonicalKey(S.buildCanonicalState({ ...base, calculationMode: 'monteCarlo', opponentCount: 1 }));
  assert.notEqual(exact1, exact2, 'opponent count must change the canonical key');
  assert.notEqual(exact1, mc1, 'calculation mode must change the canonical key');
  const reordered = S.canonicalKey(S.buildCanonicalState({
    players: [hand('Ah As')], board: hand('9h 2c 7d'), deadCards: [], calculationMode: 'exact', opponentCount: 1,
  }));
  assert.equal(exact1, reordered, 'card order must not change the canonical key');
  console.log('PASS: canonical key separation and order invariance');
}

// Cache transparency: a hit returns exactly what was stored.
{
  C.clear();
  assert.equal(C.get('k'), null);
  const value = { equity: [50, 50] };
  C.set('k', value);
  assert.equal(C.get('k'), value);
  const st = C.stats();
  assert.equal(st.hits, 1);
  assert.equal(st.misses, 1);
  console.log('PASS: exact cache transparency');
}

console.log('PASS: core equity edges suite');
