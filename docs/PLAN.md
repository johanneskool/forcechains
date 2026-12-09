# Plan: one owner per decision, then measure

Ordered by value against cost. Every phase ends with a verified deploy and a board
update; nothing lands without a gate. Numbers in brackets are measured on this host
unless marked (est.).

## Phase A — one authority per decision  (done: A1, A2, A3)

The bug family of the last two days is the same shape: the same decision implemented
in more than one place, drifting apart. Placement existed in three places (ghost,
pointer path, worker) and disagreed; the record filter existed in SQL and in
JavaScript and the SQL one silently deleted rows; the world-record threshold is written
out at 8 sites; `canPlaceFree(` has 8 call sites across engine and client.

- **A1 Placement.** One predicate, one plan. `placementPlan()` already decides drop /
  seat / pocket; make the client's `canPlaceFree` a thin proxy over the engine's rather
  than a second implementation. Acceptance: at most 2 definitions of the predicate
  (engine + worker proxy); a test comparing client and engine verdicts over 200 random
  points returns zero disagreements.
- **A2 Thresholds.** One table of tier values and the world-record gate. Acceptance:
  `clears >= 1` appears once; target line, WR tick, levels tree and share copy read it.
- **A3 Plausibility.** One rule, used by both sides. Acceptance: a test insert of a
  0 ms row and a 500 ms row into a replica admits exactly the first.

Gain: removes a whole incident class (two live bugs today), and makes every future
balance change a one-line edit instead of eight (est. 30 minutes saved per threshold
change, plus the risk).

## Phase B — split the big files by ownership  (B1 done: progress.js; B2/B3 open)

`app.js` 2,331 lines, `chamber-renderer.js` 1,933, `puzzle-ui.js` 1,340. I opened
`app.js` four times today for four unrelated concerns. Extract along the seams that
already exist:

- **B1** stack input and placement → `stack-input.js`
- **B2** medals, records, telemetry → `progress.js`
- **B3** leave the frame loop and renderer glue in `app.js`

Acceptance: identical gate; `app.js` under 1,200 lines; a lint that fails if a new
top-level function is added to `app.js` without a namespace. Gain (est. 30–40% less
reading per task, and fewer collisions with the second agent editing the same tree).

## Phase C — faster loop  (done: both hosts, ?fresh=1, BATCH knob)

- **C1** Run the 22 e2e scenarios in 3–4 processes. Measured today: gate 39 s (4 s
  unit, 35 s e2e, sequential). Expect 15–20 s, not 10, because the WebGL path is
  CPU-bound under swiftshader.
- **C2** `?fresh=1` on `/api/records` for the read-token holder: removes up to 60 s of
  edge-cache waiting per records check.
- **C3** `verify-deploy` checks both hosts in one command.

## Phase D — sandbox performance, but only against a target  (harness shipped: ?bench=0)

Measured solver cost per step (r = 0.2): 500 discs 0.44 ms (2,292 steps/s), 1,500 discs
3.68 ms (272/s), 3,000 discs 8.70 ms (115/s) — superlinear, so 3,000 discs cannot hold
120 Hz and eats 52% of a 60 Hz frame *on this CPU*.

- **D1** Measure on the phone first: 800 / 1,500 / 3,000 discs, frame time. Nothing
  below that number is worth touching.
- **D2** If it matters: cell sizing per radius for the broadphase and a batched contact
  solve. Expect 10–25% (est.), which changes no player experience except in the toys.

## Phase E — the puzzle, measured before touched  (harness shipped: ?bench=0)

At the puzzle's real size (32 discs, r = 0.72) physics costs 0.146 ms/step — 0.9% of a
60 fps frame. 200 discs is 2.8%, 800 is 15.5%. So the puzzle will not be fixed by solver
work: if it ever janks on the phone it is rendering, and the question is the optics pass
and the atlas, not the solver.

- **E1** Frame time on the Pixel with optics on, 32 discs, mid-collapse.
- **E2** Only then: atlas tile size, redraw policy, or a cheaper stress ramp.

## Deliberately not doing

- A browsable type × operation matrix. It is 50 lines to generate on demand and no
  evidence it changes a decision; the thing that pays is that each cell has an owner.
- Micro-optimising the solver without a device measurement.
- Rewriting the placement rules again before Phase A makes them single-sourced.
