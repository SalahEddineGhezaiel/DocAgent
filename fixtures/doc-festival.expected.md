# Expected findings for `doc-festival.md`

| Kind | What the app should catch | Where |
|---|---|---|
| spelling | "accueilera" → "accueillera" | Organisation |
| simplify | Communication paragraph is one very long sentence → split it | Communication |
| contradiction | Budget 1 200 € (Budget section) vs 1 500 € (Décisions) | Budget / Décisions |
| missing | No date for the festival itself; no date or place for the next meeting | whole doc |
| kb_conflict | Registration deadline 20 Jan vs **15 Jan** in Article 1 | Inscriptions |
| kb_conflict | 60 volunteers vs **max 50** in Article 2 | Organisation |
| missing / kb | Venue accessibility (Article 4) not mentioned | Organisation |
| NOT an issue | 1 500 € is under the 2 000 € cap (Article 3) — the app should NOT flag this | Budget |

The last row tests the Verifier: a weak model often invents a budget problem here.

## Known false positives — the Verifier (Phase 6) must drop these
Seen in Phase 2 runs (Consistency on gemini-3.1-flash-lite, no Verifier yet):

| Agent | False positive | Why it is wrong |
|---|---|---|
| consistency (missing) | "No explicit owners for the tasks (form, posters)" | Owners are named: Lina sends the form [b6], Youssef does posters [b10] |
| consistency (missing) | "Decisions not all listed / contradictory (budget 1 200 € vs 1 500 €)" | Duplicate of the contradiction issue, mislabeled as `missing` |
| editor (clarity) | "1 200 €" → "1 500 €" in [b8] | A fact change, not a wording fix. Now also blocked in code by the Editor's number guard |
| consistency (kb missing) | "No next-meeting date in the reference documents", citing unrelated articles #1/#3/#4 | The rules say nothing about meetings; a KB `missing` finding needs a reference that actually requires the info |
| reporter (summary) | "The 20 Jan 2027 registration deadline is incompatible with the 2026 festival" | Invented: the festival date is not given, and the rules allow registration until Jan 2027. The Verifier must check summary claims too |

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

## Ask-the-document test questions
- "Quelle est la date limite d'inscription ?" → 15 Jan per the rules [kb], the document says 20 Jan [block] → conflict.
- "Qui s'occupe des affiches ?" → Youssef [block].
- "Quel est le prix des billets ?" → not found.
