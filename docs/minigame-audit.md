# MiniGame Stabilization Project — Phase A Audit

**Audit date:** 2026-11-02  
**Audited base:** `main` at `e699cf53098ce9e499507efbe52e746901e2e14d`  
**Scope:** Current mini-game engine, test inventory, CI evidence, and outstanding PR disposition.  
**Audit-only rule:** This update changes documentation only. No gameplay or UI implementation is changed.

## Executive result

Phase A's repository inventory and PR triage are complete. The earlier audit was stale: multiple test suites and fixes landed on `main` after its initial draft. Those tests are now mapped below.

The latest observed GitHub Actions `verify` run for the audited `main` commit completed successfully on 2026-10-26 (run attempt 2). All seven workflow steps passed:
- `node ci/verify.js`
- `node ci/browser-verify.js`
- `node tests/analysis-minigame-bridge.test.cjs`
- `node tests/minigame-ev-active.test.cjs`
- `node tests/minigame-ev-boundaries.test.cjs`
- `node tests/minigame-chip-conservation.test.cjs`
- Setup / checkout / Node setup also succeeded.

This is CI evidence for the audited commit, not a fresh local execution during this audit and not physical-device QA. The latest main commit remains 2026-10-17; the Actions rerun does not mean application code changed on 2026-10-26.

**Phase A disposition:** inventory complete; test evidence reconciled; PR #29 reviewed and classified as unsafe to merge wholesale. Phase A does not certify the engine as fully proven. The remaining high-value gaps are listed under Open verification work and should be addressed in Phase B before claiming P0 stability.

## 1. Current repository and test inventory

### Main files

| File | Responsibility | Audit note |
|---|---|---|
| `minigame/minigame.js` | Runtime game loop, player actions, CPU scheduling, lifecycle, rendering | Mutable state object `A`; async CPU callbacks use epoch/hand/actor guards. |
| `minigame/rules.js` | Pure state-transition predicates and seat selection | Small pure helper module; partially covered by `ci/verify.js`. |
| `minigame/pots.js` | Pure contribution-layer and payout calculation | Returns awards and accounting totals; callers apply awards. |
| `minigame/ev.js` | Separate mini-game heuristic action-EV display | Not Solver/GTO and not an action recommendation. |
| `minigame/bet-sizing.js` | Contextual bet sizing presets | Covered by active EV / bet-sizing tests. |
| `engine.js` | Shared hand evaluator | Do not change as part of mini-game-only repairs unless a reproducible evaluator defect is found. |

### Automated test inventory

| Command / file | Verified scope |
|---|---|
| `ci/verify.js` | Core evaluator golden cases, full five-card hand distribution, exact enumeration, equity conservation, input-state round trips, cache, mini-game pot settlement fixtures, pure mini-game state predicates, and EV arithmetic. |
| `ci/browser-verify.js` + `ci/browser-verify.html` | Headless Chromium smoke test; core calculator interactions, glossary filtering, imported mini-game river settlement, stack conservation in the browser, fresh-hand completion, and transition to Hand #2. |
| `tests/analysis-minigame-bridge.test.cjs` | Analysis-to-game import contract and related source-level assertions. |
| `tests/minigame-ev-active.test.cjs` | Active EV output, hand labels, bet-sizing presets, and suppression of unsupported multiway aggressive-EV rows. |
| `tests/minigame-ev-boundaries.test.cjs` | Exact river equity, eligible-pot calculation, folded contributions, all-in responders, short-stack calls, and duplicate-card rejection. |
| `tests/minigame-chip-conservation.test.cjs` | Current-page integration harness; showdown/fold-win settlement, imported pot accounting, CPU raise/call/re-raise execution, full-raise reopening, short all-in non-reopening, deterministic CPU decision sampling, and 32-hand CPU-vs-CPU regression simulation. |

The workflow is defined in `.github/workflows/verify.yml`. It runs the seven commands above on pushes and pull requests targeting `main`.

## 2. Invariant-to-test mapping

Status labels:
- **Covered:** a deterministic assertion directly exercises the behavior.
- **Partial:** relevant tests exist, but do not exhaust the lifecycle or boundary conditions.
- **Not covered:** no direct automated test was found in the current inventory.
- **Code guard only:** implementation contains a guard, but no test was found that deliberately invalidates it.

| Invariant / behavior | Evidence on main | Status | Remaining limitation |
|---|---|---|---|
| Chip conservation in pure pot settlement | `ci/verify.js:testMiniGamePotConservation` | Covered for fixed fixtures | No property-based sweep over arbitrary contribution vectors. |
| Main pot / multiple side-pot layers | Fixed 2-layer and 3-layer fixtures with exact per-seat awards | Covered | More randomized small-state combinations would improve confidence. |
| Folded contributors cannot win | Folded player fixtures and dead-side-pot fixture | Covered for fixtures | Invalid / degenerate score inputs are not exhaustively defined. |
| Uncalled unique highest contribution is refunded | Matched and folded unmatched-contribution fixtures | Covered for fixed fixtures | Multi-way unusual contribution distributions remain candidates for broader property tests. |
| Odd-chip split and dealer-relative priority | Exact tie and clockwise dealer-priority fixtures | Covered | Other seat counts / irregular seat numbering are not exhaustively enumerated. |
| Imported seed pot is included exactly once at showdown | Current mini-game integration test and browser settlement test | Covered for tested showdown path | Imported seed-pot fold-win path is not separately isolated as a dedicated assertion. |
| Fold-win awards pot and clears it | Current mini-game integration test | Covered for tested path | Repeated/re-entrant settlement is not directly tested. |
| CPU full raise reopens action | Integration test executes CPU raise, call, and re-raise | Covered for fixture | Complex multi-raise sequences are not exhaustively enumerated. |
| Short all-in does not reopen prior actor's raise right | Integration test with exact 200-chip short increment | Covered for fixture | Multiple consecutive short all-ins / cumulative reopening cases need more coverage. |
| Round completion / fold-win predicate / all-in predicate | Pure helper assertions in `ci/verify.js` | Partial | These do not fully prove runtime actor progression through all streets. |
| All-in runout to showdown | Pure `allInRunout` / `nextActionSeat` assertions; full-hand simulation may encounter all-ins | Partial | No isolated deterministic integration scenario forces all players with chips committed through flop, turn, river, then settlement. |
| Actor validity and progression | Full-hand simulation and action tests | Partial | No exhaustive table-driven transition matrix across folds, all-ins, skipped seats, short calls and streets. |
| Stale CPU timeout protection | `A.epoch`, hand number, actor and lifecycle guards in callback | Code guard only | No deterministic test invalidates a pending callback via restart/import/next-hand and proves it is inert. |
| Tournament completion / elimination | `nextHand()` and `finish()` paths inspected | Not covered directly | No deterministic multi-hand test proving one survivor ends the tournament and prevents another deal. |
| No negative / non-integer chip values for every mutation | Legal action paths and conservation assertions | Partial | No common runtime assertion or test after every possible action and malformed external state. |
| Card uniqueness and valid board lengths | Bridge validation, evaluator and normal-deck simulation | Partial | No comprehensive current-game integration test for corrupted import payload / deck exhaustion. |
| Repeated lifecycle call cannot pay twice | Guards in `advance()`, `human()`, and hand lifecycle | Partial | Direct repeated showdown/fold-win and stale callback cases are not comprehensively tested. |

## 3. Current code observations

### State ownership

The game remains centered on one mutable state object `A`. Runtime ownership is understandable but not strictly isolated:
- `act()` validates and mutates action state, chips, history and actor position.
- `advance()` coordinates fold-win, round completion, street progression and CPU scheduling.
- `street()` changes the board and resets street-level betting state.
- `showdown()` evaluates hands, invokes settlement, applies awards and closes the hand.
- `nextHand()` performs elimination checks and starts the next hand.

This is a maintainability concern, not a confirmed runtime defect. Avoid a broad state-management refactor unless a test demonstrates that a smaller boundary repair is insufficient.

### Pot accounting

`pots.js` now refunds a unique highest unmatched contribution before deriving contribution layers. It returns `awards`, `distributed`, and `contributed`; it does not mutate stacks.

Important remaining audit point: the settlement helper contains fallback handling for unallocated layers. There is no universal assertion inside the helper that `distributed === contributed` for every possible malformed input. Fixed valid-game fixtures assert exact conservation, but malformed states with no eligible winner or missing score entries are not fully specified. Phase B should decide whether such inputs are impossible by contract and rejected at the boundary, or handled by an explicit rule. Do not silently broaden fallback behavior.

### CPU scheduling and actor lifecycle

The runtime increments `A.epoch` during hand reset, imported-scenario setup and next-hand transitions. A scheduled CPU callback captures epoch, hand number and actor, and returns without acting if any captured value is stale or the hand/tournament has ended.

This is a useful implementation guard. It is not yet proof that every asynchronous invalidation path is correct because no targeted regression test was found for stale callbacks.

## 4. Pull request disposition

### PR #30 — audit documentation

[PR #30](https://github.com/menosgrande/DealScope/pull/30) remains a documentation-only draft. This file updates the initial audit to reflect the actual test inventory and current main state. No runtime logic is changed by this PR.

### PR #29 — desktop layout and opponent-card visibility

[PR #29](https://github.com/menosgrande/DealScope/pull/29) is **not safe to merge wholesale**.

Evidence:
- PR head: `73086bf1620513af4afb82b8e73e4da63da77775`.
- Audited main: `e699cf53098ce9e499507efbe52e746901e2e14d`.
- The branches diverged from `b80ef41`; PR branch is 3 commits ahead and 3 behind main.
- GitHub reports `mergeable=false` / `mergeable_state=dirty`.
- The layout CSS in the PR targets the older three-column / player-seat structure. Main has since adopted the play-first board/history/action/analysis layout, so those CSS overrides must not be transplanted without a fresh design pass.
- The PR's opponent-card reveal condition is still a useful isolated candidate: it reveals opponents only at showdown when at least two non-folded, non-eliminated players remain. The current main branch still uses the simpler `handOver && !fold` visibility rule and does not include the PR's `out` exclusion.
- The PR's `data-seat` / `aria-label` attributes are also absent from current main and may be reconsidered separately.

Disposition: do not merge PR #29 as-is. During the later UI phase, extract the card-reveal rule and accessibility labels into a small change with direct browser assertions, then close or supersede PR #29. The desktop CSS must be redesigned against current main rather than copied.

## 5. Open verification work for Phase B

These are the remaining high-value automated checks identified by this inventory, not confirmed bugs:

1. **Actor progression matrix:** deterministic multi-seat sequences across preflop/flop/turn/river with check, call, fold, full raise, short all-in and multiple short all-ins. Assert actor validity whenever `awaiting` is true.
2. **All-in runout integration:** force two or more live contenders to be all-in before the river; prove the board reaches five cards and exactly one settlement occurs.
3. **Stale CPU callback:** schedule a CPU action, invalidate it by imported scenario / restart / next hand, then run the pending callback and assert no state mutation.
4. **Tournament completion:** drive a deterministic sequence to one surviving player; assert `finished`, no new hand, and no additional awards.
5. **Settlement input contract:** test malformed contribution / missing-score / empty-eligible inputs and document whether they are rejected or resolved. Require exact conservation for every accepted input.
6. **Action-level chip accounting:** assert nonnegative integer stack, pot, contribution and street-bet values after blinds, calls, bets, raises, all-ins, folds and settlement.
7. **Lifecycle idempotency:** prove a completed hand cannot be settled or paid a second time through any reachable public transition.

Priority order: 1–4 first, then 5–7. Keep fixes minimal and test-led.

## 6. Phase A exit assessment

| Phase A requirement | Result |
|---|---|
| Latest main and relevant source inventory | Complete |
| Existing test commands identified | Complete |
| CI result checked against exact commit | Complete: all workflow steps passed on audited main commit |
| Existing tests mapped to invariants | Complete; coverage levels and gaps recorded |
| Observed code guards separated from tested guarantees | Complete |
| PR #29 re-evaluated against current main | Complete: do not merge as-is; isolate useful logic later |
| Runtime code modified | No |
| Remaining work handed to Phase B | Complete |

**Phase A is complete as an audit and inventory phase.** It is not a declaration that P0 engine stability is complete. Phase B must close the explicit verification gaps before the mini-game can be called fully stabilized.

## Change log

- Initial audit: source ownership, lifecycle, settlement and proposed invariants.
- 2026-11-02: reconciled test inventory with current main; verified latest successful GitHub Actions run; mapped invariants to tests; documented remaining coverage gaps; reviewed PR #29 against current main. Documentation only.
