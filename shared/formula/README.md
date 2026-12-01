# Shared formula contract

`SPEC.md` is the language. `vectors.json` is the test list every engine must pass:

- server: `backend/src/modules/operations/utils/formula.util.ts` (spec: `formula-vectors.spec.ts`)
- web: `frontend/src/components/operations/ops-formula.ts`
- app: `mobile/lib/features/ops/ops_formula.dart`

Change a rule here first, then all three engines in the same change.

## Case shape

```jsonc
{
  "name": "…",
  "expression": "SUM({blocks.volume})",
  "values": { "net_weight": 40.67 },            // the entry's answers (slot keys for repeat rows)
  "units"?: { "w": "Kg,Gram", "parent.w": "Kg", "rows.w": "Kg,Gram" }, // unitsByKey
  "catalog"?: { "Kg": { "family": "mass", "factor": 1 } },
  "row"?: { "group": "g", "index": 2, "keys": ["length", "width"] },   // evaluate in repeat row 2
  "repeats"?: { "g": 3 },                        // repeat group g has 3 rows (slot keys child_1..child_3)
  "lists"?: { "blocks": [{ "volume": 6 }, …] },  // subform field key → row payloads
  "parent"?: { "net_weight": 40.67 },            // parent entry answers for {parent.*}
  "expect": 15.6                                 // or null = cannot calculate
}
```

Map to the engine context: `row` → `{ groupKeys: keys, index }`, `units` → `unitsByKey`,
the rest by the same name.

Compare numbers with `|got − expect| ≤ 1e-9 × max(1, |expect|)`.

## Details the spec leaves open (all engines do this)

- Numeric text: trimmed, matches `^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$`. No commas, hex or `Infinity`.
- The whole expression is parsed before anything is evaluated. A syntax error, unknown
  function, wrong argument count or a list ref outside an aggregate anywhere (even in an
  `IF` branch not taken) makes it "cannot calculate".
- `AND` / `OR` evaluate both sides (no short-circuit). Only `IF` skips a branch.
- Aggregates need at least one argument. A scalar argument that cannot calculate makes the
  whole call "cannot calculate"; only list rows are skipped when empty.
- `{parent.x}` is always a parent ref, never a list ref.
- A list ref looks in `lists` first, then `repeats`. Neither → cannot calculate.
- `ROUND(x, n)`: `n` truncated to a whole number and clamped to −10…10;
  `p = 10^n; s = |x|·p; f = floor(s); r = (s − f ≥ 0.5 − 1e-9) ? f + 1 : f; result = sign(x)·r / p`.
- `%` is the remainder with the sign of the left side (JS `%`, Dart `remainder`).
- Units: unit names match ignoring case and spaces. A saved unit that the field does not
  offer is ignored. Unit list lookup: plain/slot key `k_N` → `units[k_N]` then `units[k]`;
  list `{g.c}` → `units["g.c"]` then `units[c]`; parent `{parent.k}` → `units["parent.k"]`.
  The saved unit sits beside the value: `values["k__unit"]`, `row["c__unit"]`, `parent["k__unit"]`.
