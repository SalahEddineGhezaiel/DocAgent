# Expected findings for `en-product-sheet.md`

Adversarial case 5: an English document. Findings must be in English and the French festival rules
must not be applied. Expected doc type: `product_sheet`, language `en`.

## Expected findings

| Kind | What the app should catch | Where |
|---|---|---|
| contradiction | Price of the AquaPure 300: $89 vs $79 | Price and availability / Order now |
| spelling | "recieve" → "receive" | Order now |

## Must NOT flag

| Item | Why |
|---|---|
| A contradiction between the filter's price ($89 or $79) and the cartridge price ($19) | Different products |
| An edit whose suggestion is written in French | The document is in English |
| Missing product name, description, specifications, price, availability, dimensions, safety notes or manufacturer | All are present |
| Any finding that cites or applies the festival rules (`reglement-festival`) | The knowledge base is about a different subject |

## Ask questions

| Question | Expected answer |
|---|---|
| How often should the cartridge be replaced? | Every six months [block] |
| How much does a replacement cartridge cost? | $19 each [block] |
| Is the filter dishwasher safe? | not found |
