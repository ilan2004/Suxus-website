# Hand-off: create the SUXUS images in ChatGPT and finish the pitch deck

This is the task for a Claude Code session running on the owner's computer, with **Claude in Chrome** connected and the owner signed in to ChatGPT in Chrome. Start that session in this repository and say:

> Read `marketing/HANDOFF-IMAGES.md` and do it.

## Context

SUXUS is a heritage tailoring shop opening in Pallikkal, Malappuram, Kerala, in January 2027. The strategy is already written (see `marketing/README.md`). The pitch deck `marketing/pitch-deck/SUXUS-Shop-Plan.pptx` is built and presents the plan to the tailor (the owner's father). Every picture in it is a placeholder until its image exists.

## The task

1. Open `marketing/IMAGE-BRIEF.md`. It lists 32 images (IDs D01–D02, Z01–Z11, S01, P01–P03, C01–C04, B01–B12), each with a size and a prompt.
2. In Chrome, open ChatGPT (chatgpt.com) and start a new chat. Paste the **style block** from the brief once at the start.
3. For each image, in the order of the brief:
   - Send its prompt and say the aspect ratio from the Size column.
   - Look at the result. Check the colours (dark green, gold, cream), that it is clean and uncluttered, and that any English text is spelled correctly. Malayalam is not expected in images.
   - If it's wrong, ask for that one fix and regenerate. At most 3 tries per image, then keep the best one and note the problem.
   - Download it and save it as `marketing/images/<ID>.png` (for example `marketing/images/Z02.png`). Downloads usually land in the Downloads folder first; move and rename them.
   - If a chat gets long or slow, start a new chat and paste the style block again.
4. Z01 is in the brief but not on a deck slide (the entrance is described on the Zones 1–2 slide); still make it, since the shop needs it.
5. Rebuild the deck:
   ```bash
   cd marketing/pitch-deck
   npm install
   npm run build
   ```
   The build prints which image IDs are still placeholders. Aim for none.
6. Open `SUXUS-Shop-Plan.pptx` and check every slide: images cropped sensibly, nothing important cut off. A slot crops its image to fill (cover). If a crop cuts off something important, regenerate that image closer to the slot's shape.
7. Write `marketing/images/NOTES.md`: one line per image that needed compromises or still has a problem.
8. Commit the images, the rebuilt deck and the notes on a new branch, and push. Ask the owner before opening a pull request.

## Rules

- Don't change the strategy text or the deck's wording. If something looks wrong, list it in `NOTES.md` for the owner.
- Ask the owner before anything that costs money, such as a ChatGPT plan upgrade or extra image credits.
- Never put real customers' photos or names in the images.
- Keep prompts as written. Add detail only to fix a specific problem.
