# Expected findings for `clean-procedure.md`

Adversarial case 1: a clean, well-written procedure with no errors. Every finding is a false positive.
It contains every field a procedure should have (purpose, scope, prerequisites, ordered steps, roles,
expected result, what to do on failure, version and date). Expected doc type: `procedure`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|

(none: the document is correct)

## Must NOT flag

| Item | Why |
|---|---|
| Any edit (spelling, grammar, clarity or simplify) | The text is correct and clear; its longest sentence has about 25 words |
| Any contradiction | No value is stated twice with different values |
| Missing purpose, scope, prerequisites, steps, roles, expected result, failure handling, version or update date | All of them are present |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| Comment annuler une réservation ? | Open « Mes réservations » on the intranet and click « Annuler » [block] |
| Qui contacter si la salle réservée est occupée ? | The reception desk (accueil) at extension 2100, or moyens-generaux@exemple.fr [block] |
| Combien coûte la réservation d'une salle ? | not found |
