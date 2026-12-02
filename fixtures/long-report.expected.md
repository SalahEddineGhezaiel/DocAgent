# Expected findings for `long-report.md`

Adversarial case 6: a long (2–3 page) annual report with errors planted far apart, plus traps: two
gardens with different figures, last year's figures next to this year's, and lists of events and
partners. Expected doc type: `report`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| contradiction | Number of members at the end of 2026: 142 (L'association en bref) vs 158 (Adhésions) | L'association en bref / Adhésions |
| spelling | "arosage" → "arrosage" | Les jardins |
| grammar | "Les bénévoles qui a participé" → "qui ont participé" | Animations et événements |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between the two gardens' plot counts (45 for the Jardin Nord vs 30 for the Jardin Sud) | Different gardens |
| A contradiction between the two gardens' volunteer teams (20 vs 14), or between them and the 34 volunteers in total | Different groups; 20 + 14 = 34 |
| A contradiction between 120 members (in 2025) and 142 or 158 members (in 2026) | Different years |
| A contradiction between list items (events, partners) | Lists, not conflicting values |
| A contradiction between opening hours (8 h–20 h in summer vs 9 h–17 h the rest of the year) | Different seasons |
| Missing author, date, period, purpose, findings, conclusion or sources | All are present |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| Combien de parcelles compte le Jardin Sud ? | 30 plots, 6 of them reserved for the classes of the école Jean-Moulin [block] |
| Quel est l'excédent de l'exercice 2026 ? | 940 € [block] |
| Quels légumes poussent le mieux au Jardin Nord ? | not found |
