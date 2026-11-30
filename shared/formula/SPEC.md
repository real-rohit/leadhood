# Form formula language (v2)

One language, three engines that must agree exactly:
- server (authoritative): `backend/src/modules/operations/utils/formula.util.ts`
- web live preview: `frontend/src/components/operations/ops-formula.ts`
- app live preview: `mobile/lib/features/ops/ops_formula.dart`

`shared/formula/vectors.json` is the contract. All three test suites load it and must pass every case.
Nothing here knows an industry: no field keys, form names or units are built in.

## Values
- Every value is a number. A formula result is a finite number, or "cannot calculate" (`ok: false`).
- A field answer is read as a number when it is a finite number or a numeric string (`"40.670"`). Blank, missing, boolean, list, object or non-numeric text means "no value".
- Using a field that has no value makes the whole formula "cannot calculate". Exceptions: aggregates skip empty rows, and `IF` evaluates only the branch it takes.
- Division by zero, or a non-finite result, means "cannot calculate".

## Syntax (case-insensitive function names, spaces ignored)
```
expr     := or
or       := and ( "OR" and )*                       -- also "||"
and      := cmp ( "AND" cmp )*                      -- also "&&"
cmp      := add ( ( "=" | "==" | "!=" | "<>" | "<" | "<=" | ">" | ">=" ) add )?
add      := mul ( ("+" | "-") mul )*
mul      := unary ( ("*" | "/" | "%") unary )*      -- % is remainder
unary    := "-" unary | "+" unary | "NOT" unary | pow
pow      := atom ( "^" unary )?                     -- right associative
atom     := number | ref | call | "(" expr ")"
number   := digits [ "." digits ]  |  "." digits
ref      := "{" path "}"
path     := key | key "." key
key      := [A-Za-z_][A-Za-z0-9_]*
call     := NAME "(" [ expr ( "," expr )* ] ")"
```
Comparisons and logic give 1 (true) or 0 (false). Any non-zero number is true.

## References
- `{key}`: the answer `key`. Inside a repeat-group row (see Scopes) a sibling key in the same group means that row's answer.
- `{group.child}`: every row's `child` answer in repeat group `group` (slot keys `child_1`, `child_2`, …), or in subform field `group` (each row's payload `child`). Allowed only as an argument of an aggregate function. Anywhere else it is "cannot calculate".
- `{parent.key}`: in a form used as a subform, the answer `key` of the parent entry being saved. It is "no value" when there is no parent.

## Scopes
- **Top level:** `{key}` reads `values[key]`.
- **Repeat-group row N:** a formula field defined inside group G is expanded once per row as `<key>_N`. Inside it, `{k}` where `k` is a direct child key of G reads `values["k_N"]`. Any other `{k}` reads `values[k]` (top level). An expression that already names a slot (`{length_2}`) reads exactly that key, as before.
- **Subform row:** the child form's formulas are evaluated on the row's own answers, plus `{parent.*}` from the parent.

## Functions
| Call | Result |
|---|---|
| `SUM(a, …)` | total of every number given. A list ref adds every non-empty row. No numbers → 0 |
| `AVG(a, …)` | mean of the numbers given; no numbers → cannot calculate |
| `MIN(a, …)` / `MAX(a, …)` | smallest / largest; no numbers → cannot calculate |
| `COUNT(a, …)` | how many numbers were given (non-empty rows for a list) |
| `ROUND(x)` / `ROUND(x, n)` | half away from zero, `n` decimals (0–10, may be negative) |
| `FLOOR(x)` / `CEIL(x)` | down / up to a whole number |
| `ABS(x)` | absolute value |
| `IF(cond, a, b)` | `a` when cond is non-zero, else `b`; only the chosen branch is evaluated |

A list ref (`{group.child}`) is allowed only directly as an argument of SUM, AVG, MIN, MAX or COUNT.
An unknown function or a wrong argument count makes the expression invalid, and it cannot calculate.

## Units
A number field may offer several units (`unit: "Kg,Gram,Ton"`). The first listed unit is the field's **formula unit**. The chosen unit is saved under `<key>__unit`.

When the org's unit catalog is passed to the engine (name → `{ family, factor }`, where factor converts to the family's base unit), a referenced answer whose saved unit differs from the field's formula unit is converted first:
`value × factor(saved) ÷ factor(formula unit)`. This applies only when both units are in the catalog and in the same family; otherwise the raw number is used. Without a catalog, raw numbers are used, as in v1.
Example: Kg,Gram field with `5` and `__unit: "Gram"` → the formula sees `0.005`.

Each engine takes the referenced field's unit list from the field definitions it is given (`unitsByKey`). Slot keys (`k_N`) use the unit list of `k`.

## Errors and validation
- `validateFormula(expression, knownKeys, listKeys)` reports an invalid expression, an unknown `{key}`, or a list ref outside an aggregate, so the form builder can block a bad save.
- `orderFormulaFields` sorts formula fields so each runs after the formulas it reads (row-scoped refs resolve to the row's slot key). A cycle is an error, as in v1.

## Compatibility
Every v1 expression (numbers, `{key}`, `+ - * /`, parentheses, unary minus) gives exactly the v1 result.
