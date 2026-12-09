# SUXUS marketing and brand plan

Everything for the shop's brand, content and launch, ready to show and to build from.

| File | What it is |
|---|---|
| `strategy/01-content-and-brand-playbook.pdf` | The content plan: brand brief, the educational series ("The Tailor's Tape"), all content pillars, launch and seasonal calendar, systems, storyboard briefs, ChatGPT prompts. Editable version: the "SUXUS Content & Brand Playbook" doc on Claude. |
| `strategy/02-looking-good-and-fit.md` | What makes a person look good, and how a tailor controls each factor |
| `strategy/03-shop-and-brand-system.md` | The shop plan: positioning, the nine zones, fabric cards, test bench, colour corner, the Fit Card service, what to do first |
| `IMAGE-BRIEF.md` | Every image needed, with ID, size and ChatGPT prompt |
| `HANDOFF-IMAGES.md` | Instructions for a Claude session on your computer to make the images in ChatGPT and finish the deck |
| `pitch-deck/SUXUS-Shop-Plan.pptx` | The pitch deck for Dad (22 slides; pictures are placeholders until images exist) |
| `pitch-deck/build-deck.cjs` | Builds the deck and drops in images from `images/` |
| `images/` | Where the generated images go, named `<ID>.png` |
| `instagram/` | Profile picture designs |

## Rebuild the deck after adding images

```bash
cd marketing/pitch-deck
npm install
npm run build
```

## Still to decide (from the deck's last content slide)

- How many years the tailor has worked (the playbook's "30 years" is a placeholder)
- Delivery time promised at booking
- Fit promise: days of free alterations
- Eid booking cut-off date
- Shop layout (which wall faces the door, where the counter is), to place the zones
