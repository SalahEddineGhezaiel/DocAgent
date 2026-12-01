# DocAgent — test fixtures

Split this into the files named below.

---

## File: `knowledge/reglement-festival.md` (knowledge base for RAG)

```markdown
# Règlement du Festival Solidaire 2026

## Article 1 — Inscriptions
Les inscriptions des associations participantes sont ouvertes du 1er décembre 2026 au 15 janvier 2027 inclus. Aucune inscription ne sera acceptée après cette date.

## Article 2 — Bénévoles
Chaque édition accueille au maximum 50 bénévoles, pour des raisons d'assurance. Chaque bénévole doit signer la charte avant le début du festival.

## Article 3 — Budget
Le budget de chaque stand est plafonné à 2 000 €. Toute dépense supérieure doit être validée par le bureau.

## Article 4 — Lieu
Le festival se déroule obligatoirement dans un lieu accessible aux personnes à mobilité réduite.
```

---

## File: `fixtures/doc-festival.md` (document with planted errors)

```markdown
# Compte rendu de réunion — Festival Solidaire 2026

Réunion du comité d'organisation. Présents : Amira, Youssef, Lina, Karim.

## Organisation générale
Le festival aura lieu à la salle des fêtes de la ville. Nous avons décidé que le festival accueilera environ 60 bénévoles pour gérer les stands, l'accueil et la logistique.

## Inscriptions
Les associations peuvent s'inscrire jusqu'au 20 janvier 2027. Le formulaire sera envoyé par Lina la semaine prochaine.

## Budget
Le budget total alloué au stand d'accueil est de 1 200 €. Karim a précisé que ce montant couvre la décoration, les boissons et l'impression des affiches.

## Communication
Youssef s'occupe des affiches et des réseaux sociaux, il faudrait que les affiches soient prêtes assez tôt pour que les associations et le public puissent être informés à temps et que la communication sur les réseaux sociaux puisse commencer avant les vacances, ce qui permettrait d'avoir plus de visibilité.

## Décisions
- Le budget du stand d'accueil est fixé à 1 500 €.
- La prochaine réunion aura lieu dans deux semaines.
```

---

## Expected findings (your checklist)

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

### Structured data you should get (roughly)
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

### Ask-the-document test questions
- "Quelle est la date limite d'inscription ?" → 15 Jan per the rules [kb], the document says 20 Jan [block] → conflict.
- "Qui s'occupe des affiches ?" → Youssef [block].
- "Quel est le prix des billets ?" → not found.
