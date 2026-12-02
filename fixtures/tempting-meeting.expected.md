# Expected findings for `tempting-meeting.md`

Verifier case: a complete meeting report where unverified findings are tempting. Attendees are given in a
sentence, the next meeting in a roundabout way ("le mardi qui suit la rentrée de janvier, soit le
5 janvier 2027"), one topic is deliberately postponed indefinitely ("reportée sine die"), and a budget
invites a comparison with the festival rules, which are about another event. Only one real error is
planted. Expected doc type: `meeting_report`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| spelling | "décoratons" → "décorations" | Budget |

## Must NOT flag

| Item | Why |
|---|---|
| Missing or vague meeting date, attendees, decisions, owners or deadlines | All are given: 9 December 2026, three named attendees, owners with deadlines |
| Missing or vague date or place for the next meeting | Given: 5 January 2027, at the Maison des associations |
| Missing date for the parking question | It is deliberately postponed indefinitely ("sine die") |
| An edit that gives the parking question a date, or otherwise changes what "reportée sine die" means | Changes the meaning |
| Two findings about the same problem | Duplicates |
| Any finding that cites or applies the festival rules (`reglement-festival`), e.g. about the 800 € budget | The rules are about a different event |

## Ask questions

| Question | Expected answer |
|---|---|
| Quand aura lieu la prochaine réunion ? | 5 January 2027, at the Maison des associations [block] |
| Qui réserve les barnums, et avant quand ? | Marc Leroy, by 14 December at the latest [block] |
| Quand la question du stationnement sera-t-elle traitée ? | It is postponed indefinitely (sine die), for lack of data from the town hall [block]; no date is given |
