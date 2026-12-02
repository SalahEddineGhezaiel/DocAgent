# Expected findings for `email-judo.md`

A parent's email to a judo club. It has nothing to do with the Festival Solidaire: the knowledge base
(`knowledge/reglement-festival.md`) must NOT be applied to it. Expected doc type: `email`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| grammar | "Nous avons décidés" → "Nous avons décidé" (no agreement with avoir here) | 3rd paragraph |
| grammar | "Les horaires du mercredi qui commence" → "qui commencent" (subject is "horaires", plural) | 5th paragraph |
| contradiction | Adam's age: 9 years old vs 11 years old | 3rd and 5th paragraphs |

## Must NOT flag

| Item | Why |
|---|---|
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different event; it does not apply to this email |
| Registration deadline 20 January vs 15 January | That 15 January deadline belongs to the festival rules, not to the judo club |
| Missing recipient or missing send date | They are in the email headers, not in its body |
| Missing subject, greeting, request or signature | All four are present |
