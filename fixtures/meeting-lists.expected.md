# Expected findings for `meeting-lists.md`

Adversarial case 4: bullet lists (attendees, skills, qualities). Each list item is its own block, so
list values sit in different blocks: they are lists, not contradictions. One real contradiction is
planted. Expected doc type: `meeting_report`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| contradiction | Next meeting date: 12 April vs 19 April 2027 | Décisions / Divers |
| spelling | "compétance" → "compétence" | Qualités attendues |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between attendees (Nadia, Thomas, Sarah) or with the excused absentee (Julie) | A list of people |
| A contradiction between skills (Python, SQL, data visualization) | A list of skills |
| A contradiction between qualities (rigueur, esprit d'équipe, compétence rédactionnelle) | A list of qualities |
| Missing meeting date, attendees, decisions, owners or deadlines | All are present |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| Qui publie l'offre d'emploi, et avant quelle date ? | Thomas, before 15 March 2027 [block] |
| Quelles compétences sont recherchées ? | Python, SQL and data visualization [block] |
| Quel est le salaire proposé pour le poste ? | not found |
