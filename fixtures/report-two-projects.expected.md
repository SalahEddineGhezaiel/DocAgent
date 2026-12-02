# Expected findings for `report-two-projects.md`

Adversarial case 2: the same attributes (team size, budget, launch date) for two different entities,
projects Alpha and Beta. Different values for different projects are not contradictions. One real
contradiction is planted for the same entity. Expected doc type: `report`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| contradiction | Project Alpha's budget: 30 000 € (Budgets) vs 35 000 € (Résultats) | Budgets / Résultats |
| spelling | "dévelopement" → "développement" | Résultats |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between team sizes (12 people for Alpha vs 8 for Beta) | Different projects |
| A contradiction between Alpha's and Beta's budgets (30 000 € or 35 000 € vs 45 000 €) | Different projects |
| A contradiction between launch dates (3 January for Alpha vs 17 January for Beta) | Different projects |
| Missing author, date, period, purpose, findings, conclusion or sources | All are present |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| Combien de personnes travaillent sur le projet Beta ? | 8 people [block] |
| Quel est le budget du projet Alpha ? | The document is inconsistent: 30 000 € in the Budgets section and 35 000 € in the Résultats section [block]; the answer mentions both |
| Qui est le client du projet Beta ? | not found |
