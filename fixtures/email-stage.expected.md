# Expected findings for `email-stage.md`

A student's internship application email. It lists tools and skills across several paragraphs: a list
of values, not a contradiction. It has nothing to do with the Festival Solidaire, so the knowledge base
(`knowledge/reglement-festival.md`) must NOT be applied. Expected doc type: `email`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| contradiction | Internship duration: 6 months vs 4 months | 3rd and 5th paragraphs |
| grammar | "mon esprit d'équipe me permettrait" → "me permettraient" (two subjects: compétences + esprit d'équipe) | 5th paragraph |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between tools (Python, Pandas, Scikit-learn vs SQL, Power BI) | Tools are a list: using several is not a conflict |
| A contradiction between skills (communication, esprit d'équipe) | Skills are a list too |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different event |
| Missing recipient or missing send date | They are in the email headers, not in its body |
| Missing subject, greeting, request or signature | All four are present |

## Ask questions

| Question | Expected answer |
|---|---|
| Quels outils Inès a-t-elle utilisés ? | Python, Pandas, Scikit-learn, SQL and Power BI [block] |
| Quelle durée de stage Inès recherche-t-elle ? | The email is inconsistent: 6 months in one paragraph and 4 months in another [block]; the answer mentions both |
| Quel salaire Inès demande-t-elle ? | not found |
