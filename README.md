# Fast makefun-diff

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/h05meigames2/diff-speed-27nov26/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/h05meigames2/diff-speed-27nov26/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

Entry for the [diff-speed-01-run-20261126 bounty on make.fun](https://make.fun/bounty/diff-speed-01-run-20261126): a faster drop-in for makefun-diff 1.0.0. `solve.js` returns byte-for-byte the same patch makefun-diff 1.0.0 returns — same line splitting (only `\n`), same common prefix/suffix trim, same Myers greedy search (furthest point per diagonal, deletion wins a tie, no edge pruning), same `makefun-diff/1` patch format — but runs it much faster.

How it is faster: the reference keeps a persistent linked-list path per diagonal, allocating small objects at every (d, k) step. This implementation runs the same greedy search over `Int32Array` V-rows and records only the post-edit x and the edit kind per step, packed in one `Uint32Array`; the edit script is then rebuilt by walking that record backwards from (N, M). No per-step allocation, no linked lists, no V snapshots. Tokenizing uses one `indexOf` loop with `slice`, and the patch is built straight into an array joined once.

## Layout

- `solve.js` — dependency-free ES module; exports `run(input)` for `{ old, new }`.
- `main.ts` — the harness driver: reads `/input/cases.json` (or `$MAKEFUN_INPUT_DIR`), answers each case with `run()`, writes `/output/answers.json` (or `$MAKEFUN_OUTPUT_DIR`).

## Test locally

```sh
# practice set from the kit (4 cases, must match the reference exactly)
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=/tmp/out node main.ts
node -e "const a=require('/tmp/out/answers.json');const e=require('<kit>/practice/reference/expected.json');console.log(a.length, e.cases.every((c,i)=>c.output===a[i]))"
```
