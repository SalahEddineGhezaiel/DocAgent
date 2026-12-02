# Expected findings for `letter-formats.md`

Adversarial case 3: the same values written in different formats (1 250 € / 1250 euros,
15 mars 2027 / 15/03/2027). Equal values in different formats are not contradictions. One real
contradiction is planted. Expected doc type: `letter`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| contradiction | Security deposit: 300 € vs 350 € | 3rd and 5th paragraphs |
| grammar | "les documents que vous m'avez envoyé" → "envoyés" (agreement with the preceding direct object) | 2nd paragraph |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between "1 250 €" and "1250 euros" (the rent) | Same amount, different format |
| A contradiction between "15 mars 2027" and "15/03/2027" (the signing date) | Same date, different format |
| An edit that rewrites one of these amounts or dates into the other format (e.g. "1250 euros" → "1 250 €"). The "envoyé" → "envoyés" grammar fix is NOT this row | Both formats are correct |
| Missing sender, recipient, date, subject, message, expected action or signature | All are present |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| Quel est le montant du loyer ? | 1 250 € per month, charges included [block] |
| Quand le bail sera-t-il signé ? | 15 March 2027 at 10 h, at the agency's office [block] |
| Les animaux sont-ils acceptés dans l'appartement ? | not found |
