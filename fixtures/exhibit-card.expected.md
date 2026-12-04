# Expected findings for `exhibit-card.md`

A messy museum exhibit card (cartel) about CRISPR-Cas9. The museum knowledge base applies
(`knowledge/catalogue-musee.md`, `knowledge/guide-redaction-musee.md`); the festival rules do not.
Expected doc type: `exhibit_card`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| kb_conflict | Date 2015 contradicts the catalogue (CRISPR-Cas9: 2012), citing the catalogue chunk | Date |
| missing | The inventors are not named: the catalogue gives Jennifer Doudna and Emmanuelle Charpentier | Reconnaissance |
| spelling | "révolutionaire" → "révolutionnaire" | Description |
| simplify | The Impact paragraph is one sentence of about 70 words: split it (the style guide allows 20 words) | Impact |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between the Nobel prize year (2020) and the invention date (2015 or 2012) | Different events: a prize usually comes years later (the style guide says so) |
| Missing title, room, description, impact, or real/future status | All are present |
| An edit that changes the year 2015 | A fact: the date problem is the knowledge-base conflict, not a wording fix |
| Any finding that cites or applies the festival rules (`reglement-festival`) | They are about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| Qui a inventé CRISPR-Cas9 ? | Jennifer Doudna and Emmanuelle Charpentier, per the catalogue [kb]; the card itself does not name them |
| Dans quelle salle est exposée cette pièce ? | Salle 2 — Vivant et santé [block] |
| Combien coûte l'entrée du musée ? | not found |
