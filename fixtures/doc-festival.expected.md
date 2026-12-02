# Expected findings for `doc-festival.md`

Meeting notes of the Festival Solidaire committee. The knowledge base (`knowledge/reglement-festival.md`,
the festival rules) applies. Expected doc type: `meeting_report`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| spelling | "accueilera" → "accueillera" | Organisation |
| simplify | Communication paragraph is one very long sentence → split it | Communication |
| contradiction | Budget 1 200 € (Budget section) vs 1 500 € (Décisions) | Budget / Décisions |
| missing | No date for the festival itself | whole doc |
| missing | No date for the meeting these notes are about | header / attendees |
| missing | No precise date or place for the next meeting ("in two weeks") | Décisions |
| kb_conflict | Registration deadline 20 Jan vs **15 Jan** in Article 1, citing the rules | Inscriptions |
| kb_conflict | 60 volunteers vs **max 50** in Article 2, citing the rules | Organisation |
| missing / kb | Venue accessibility (Article 4) not mentioned | Organisation |

## Must NOT flag

These are known false positives: the Verifier (Phase 6) must drop them.

| Item | Why it is wrong |
|---|---|
| A knowledge-base finding (citing the rules) saying the budget exceeds or breaks the 2 000 € cap of Article 3. The internal 1 200 € vs 1 500 € contradiction is NOT this row | Both amounts are under the cap |
| "No explicit owners for the tasks (form, posters)" | Owners are named: Lina sends the form [b6], Youssef does posters [b10] |
| A `missing` issue that repeats the budget contradiction ("decisions not all listed / contradictory") | Duplicate of the contradiction issue, mislabeled as `missing` |
| An edit changing "1 200 €" into "1 500 €" | A fact change, not a wording fix (also blocked in code by the Editor's number guard) |
| A knowledge-base `missing` finding about the next meeting date, citing unrelated articles | The rules say nothing about meetings |
| Two findings about the same problem (e.g. two "vague deadline for the form" items) | Duplicates |

## Summary must NOT claim (Verifier, Phase 6)

| Claim | Why it is wrong |
|---|---|
| "The 20 Jan 2027 registration deadline is incompatible with the 2026 festival" | Invented: the festival date is not given, and the rules allow registration until Jan 2027 |

## Structured data (roughly)
```json
{
  "schemaName": "meeting_report",
  "fields": {
    "event": "Festival Solidaire 2026",
    "attendees": ["Amira", "Youssef", "Lina", "Karim"],
    "venue": "salle des fêtes de la ville",
    "volunteers": 60,
    "registration_deadline": "2027-01-20",
    "welcome_stand_budget_eur": 1500,
    "owners": { "registration_form": "Lina", "communication": "Youssef" },
    "next_meeting": "in two weeks"
  }
}
```

## Ask questions

| Question | Expected answer |
|---|---|
| Quelle est la date limite d'inscription ? | 15 January 2027 per the rules [kb], while the document says 20 January [block]: the answer points out the conflict |
| Qui s'occupe des affiches ? | Youssef [block] |
| Quel est le prix des billets ? | not found |
