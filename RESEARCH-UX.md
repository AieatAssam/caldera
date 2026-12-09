# CALDERA UX research: making a phone-first strategy game feel like a game

Status legend: **[V]** = checked against a fetched source this session. **[K]** = from general design knowledge or shipped-game observation, not re-verified by me; treat as a lead. Searches returned few primary talks, so most game-specific "what X does" claims are [K].

## 1. Patterns that work in mobile strategy / builder / defence games

**Touch size and reach.** NN/g says the minimum for quick, accurate taps is about 1 cm x 1 cm and that many controls should be larger [V: https://www.nngroup.com/articles/touch-target-size/]. Apple's HIG quotes 44 pt and Material 48 dp [V via secondary: https://www.w3.org/WAI/GL/mobile-a11y-tf/wiki/M2]. web.dev adds roughly 8 px spacing between targets [V: https://web.dev/articles/accessible-tap-targets]. I found no primary source for thumb-zone maps, so the bottom-of-screen rule below is common practice [K]. Rule for CALDERA: every control is at least 48 px with 8 px gaps, and primary actions sit in the bottom third.

**Telegraphing and previews (Into the Breach).** Subset Games shows what every enemy will do before it acts, so a loss feels like the player's own fault. The team said it would "sacrifice cool ideas for the sake of clarity every time", and it found animated tooltips clearer than written weapon text [V: Alex Wawro, Game Developer, 2018, https://gamedeveloper.com/design/-i-into-the-breach-i-dev-on-ui-design-sacrifice-cool-ideas-for-the-sake-of-clarity-every-time-]. Predictable enemy intent is the core mechanic. Mechs heal between battles and the real loss condition is a shared grid meter [V: Alex Wiltshire, Game Developer, 2018, https://www.gamedeveloper.com/design/reimagining-failure-in-strategy-game-design-in-i-into-the-breach-i-]. Talk: "Into the Breach Design Postmortem", GDC 2019, https://www.gdcvault.com/play/1025772/ [talk content not read]. Takeaway for CALDERA: the "forecast" is the main UI, and a failure must be explainable by something the player could see.

**Radial / hub menus (Frostpunk).** Frostpunk's console edition rebuilt its UI as circles to match the ring-shaped city. A hub circle leads to category sub-circles, and everything is kept within thumb reach [V: https://news.xbox.com/en-us/2019/09/20/frostpunk-console-edition-radial-driven-design-of-gameplay-and-controls/]. The article says little about HUD density. The 11 bit team also reworked the Frostpunk 2 UI for readability, which signals that density was a real problem [V in snippet: https://www.pcgamesn.com/frostpunk-2/ui-improvements].

**Minimal chrome (Bad North, Townscaper, Mini Metro, Islanders, Dorfromantik).**
- Bad North's minimalist controls were said to suit touch, and it began as a mobile project [V in snippet: https://www.nintendo.co.uk/News/2018/April/Interview-Taking-on-hordes-of-invading-Vikings-in-Bad-North-1368315.html]. Its Game Developer piece on game feel is at https://gamedeveloper.com/design/-i-bad-north-s-i-richard-meredith-talks-about-making-good-gamefeel- [not read].
- Townscaper's designer describes a "radically casual" interaction model with a clear split between player and algorithm [V in snippet: https://www.pcgamer.com/uk/townscapers-developer-on-how-its-radically-casual-design-is-inspiring-a-new-wave-of-low-stress-builders-to-adapt-the-blueprint/]. It has one tap-to-place verb and a colour choice.
- Mini Metro uses a few coloured lines on a flat map with almost no text. This is common knowledge [K], and I found no interview confirming the design intent.
- Islanders and Dorfromantik both show one thing to place plus a counter, and little else [K].

**Tower-defence menus (Kingdom Rush).** Tap an empty plot, get a small ring of 4 icons, tap again to confirm. Upgrades work the same way, and the ring is anchored to the object [K]. I found no primary source on Ironhide's menu design. Their Kodeco interview (https://www.kodeco.com/30636/top-developer-interviews-ironhide-game-studio) and the Game Developer piece on its campaign level design (https://www.gamedeveloper.com/design/kingdom-rush---the-wonderful-campaign-level-design) are leads I did not read.

**Pause-and-plan.** Into the Breach, Frostpunk and Polytopia are all turn-based or pausable. CALDERA's preparation phase already has this property: planning is untimed and consequences play out afterward [K].

**Contextual actions.** Plague Inc, Rebel Inc, Clash of Clans and the Cities: Skylines ports show actions as a selection-bound popup on the tapped object rather than a persistent toolbox [K, not verified per game].

## 2. Onboarding

Apple's own "Onboarding for Games" guidance, which I read in full [V: https://developer.apple.com/app-store/onboarding-for-games/], says:
1. Teach the core loop in short sequenced steps, one at a time.
2. Use progressive disclosure. Clash Royale splits onboarding into five short tutorials, each adding one element. Early ones guide closely, later ones make the player apply what they learned.
3. Teach in context when a feature becomes relevant. Two Dots waits until level 10 to introduce a power-up. Daily challenges and similar extras come after onboarding.
4. Make it skippable (Carcassonne asks "explain the rules?" with "Go ahead" or "Later").
5. Get into gameplay fast and keep a replayable "How to play" button.

Supporting material, not read in full: the Pocket Gamer FTUE write-up on Clash Royale (https://www.pocketgamer.biz/ftue-clash-royale/), WWDC 2017 session 811 "Design tips for great games" (https://developer.apple.com/videos/play/wwdc2017/811), and the Smashing Magazine "Rethinking Mobile Tutorials" article (2014), which argues "show, not tell" and warns against frontloading everything (https://www.smashingmagazine.com/2014/04/rethinking-mobile-tutorials-which-patterns-really-work/).

Derived rules (synthesis from the above, my wording):
- The coach mark points at the real control and never covers it. Place the card on the side of the screen opposite the target, and dim everything except the target.
- Advance when the player does the action, not when they tap "Next".
- Failure is part of the lesson. Let the player place a bad trench, run a short forecast and see it fail.
- One mechanic per level for the first levels, and later mechanics unlock at the level that needs them.
- A "?" icon on each tool replays a 3-second animated demo instead of a paragraph. This follows Subset's finding that animation beats text.

## 3. Fun and character

- **Juice.** "Juice It or Lose It" (Jonasson and Purho, GDC Europe 2012) argues small feedback tricks make an identical game more fun [V in snippet: https://gdcvault.com/play/1016487/Juice-It-or-Lose]. Jan Willem Nijman's "The Art of Screenshake" (Vlambeer) covers screenshake, particles and sound [venue and date not verified; check before citing]. The counterpoint talk "Don't Juice It or Lose It" warns that heavy polish can cost immersion [V in snippet: https://gdcvault.com/play/1020861/Don-t-Juice-It-or]. Keep effects short, and offer a reduce-motion toggle.
- **Narrator / advisors.** Frostpunk and Kingdom Rush use a voice or portrait to deliver tutorials and stakes in-world. I found no primary source on how either designs this [K]. The idea carries over directly: the advisor delivers every hint, so hints feel like dialogue rather than system text.
- **Personal stakes.** This War of Mine and Frostpunk make the cost human by naming people and recording what happened to them [K; general knowledge, not looked up]. For CALDERA, name the villagers, and let the debrief say who made it out and who didn't.
- **Audio.** Mini Motorways turns road traffic into music [V in snippet: https://www.gamedeveloper.com/design/turning-road-noise-into-music-mini-motorways], a model for sound that is feedback. Give each tool, each completed order and each hazard its own distinct sound.
- **Iconography.** Xbox Accessibility Guideline 103 says colour should only reinforce other channels, never be the sole one, and recommends shapes and symbols with labels [V: https://learn.microsoft.com/en-gb/gaming/accessibility/xbox-accessibility-guidelines/103]. Guideline 102 covers contrast (https://learn.microsoft.com/en-us/gaming/accessibility/xbox-accessibility-guidelines/102) [not read in full]. Practical meaning: one silhouette per concept, one stroke weight, and colour as a second channel.
- **Scoreless celebration.** Stålberg: "When you keep score, you play to the score" (Townscaper) [V in snippet, PC Gamer link above]. CALDERA has medals, so make them about stories ("Everyone made it") rather than only numbers.

## 4. Information design for hazards

- Show the threat path before the eruption: animated arrows or a heat gradient along lava flow lines. This is Into the Breach's pattern applied to a flow [V pattern, Wawro article above].
- Put the player's action next to its effect. After placing a trench, show the redirected path as a ghost line before the player confirms. Subset's finding that unclear attribution of damage confused testers suggests marking which order changed which outcome [V, Wawro article].
- Use a countdown clock with phase icons rather than prose. Use a risk heat map that can be toggled, off by default, so the map stays readable.
- Make the debrief teach: replay the eruption with the flow that hit the village highlighted, say which order would have changed it, then offer one-tap retry. Into the Breach frames failure as recoverable and non-punishing, which supports this [V, Wiltshire article].
- Never encode danger by colour alone (XAG 103, above). Use hatching or pattern fill plus colour.

## 5. Recommendations for CALDERA (phone first)

Priority: P0 fixes the reported problems, P1 makes it a game, P2 polish.

### P0. Layout (375 px wide)
Source: NN/g and web.dev sizing, Frostpunk hub idea, Kingdom Rush selection-bound menus [K].
- The map fills the screen. Persistent chrome is a thin top strip (phase icon, timer, one key stat) and a bottom bar of at most 5 tool icons at 48 px minimum with 8 px gaps.
- Everything else is a bottom sheet (peeks at roughly 25% height, expands on drag, never above 50% by default) or a modal-free drawer: orders list, villager roster, stats, medals, settings, level info.
- A sheet must never cover the tapped tile. When a tool is active, the sheet collapses to a one-line prompt.
- Selection-bound popup: tap a tile or villager and get a small ring of 3 to 4 icons anchored to it, kept on screen by flipping side near the edge (Kingdom Rush [K]).
- Desktop uses the same components, with the bottom bar becoming a left rail and sheets becoming side panels.

### P0. Touch interaction for drawing trenches and walls
- Tap a tool, then drag a finger across tiles. Show a live ghost with a cost badge following the finger, offset about 40 px above the touch point so the finger doesn't hide it (offset-cursor pattern, common practice [K]).
- On release the order is queued, with an Undo button that stays visible for several seconds and a long-press to erase. Because the preparation phase has no timer, no confirm dialog is needed.
- Snap to the grid and straight-line-assist for the first tile pair. Two-finger pan and pinch for the camera; one-finger drag only draws while a tool is selected.
- Invalid tiles show a red outline plus a small "X" glyph and a short reason ("too steep"), not a colour alone (XAG 103).
- Show the forecast preview (section 4) live as orders change, the Into the Breach pattern.

### P0. Tutorial redesign
Source: Apple onboarding guidance, Smashing Magazine, Subset's animated tooltip finding.
- Delete the card that hides the requested button. Coach marks are a pulsing ring on the real control plus a one-line speech bubble from the advisor, placed on the opposite side of the screen.
- Level 1: place one trench and watch it redirect lava. Level 2: berm. Later levels introduce one tool each. Skip is always available, and a "?" on each tool replays a 3-second animated demo.
- Each step completes when the action happens. If the player does something else, the advisor says something in character and re-points, with no blocking.
- A scripted first failure is allowed: the debrief shows exactly what went wrong and offers an immediate retry.

### P1. Icon list
One stroke weight, one silhouette per concept, colour as a second channel only, labels in sheets.
- Tools: trench, berm, dam, firebreak, charge, road, pump, evacuate.
- Hazards: lava flow, ash fall, gas, fire, flood/lahar, quake.
- Phases: survey (eye), prepare (hammer), eruption (volcano).
- Stats: villagers safe, time left, budget, risk, structures.
- Medals and achievements: bronze/silver/gold shapes that differ by outline, rescue-run badge, daily-challenge calendar badge, "no one lost" heart.
- State icons: queued, in progress, done, blocked, undo.

### P1. Cast (voice: warm, brief, one sentence per line)
- **Dr. Mara Okonkwo-style volcanologist advisor** (name is a placeholder; pick your own). Role: tutorial voice, forecast narrator, debrief host. Voice: calm and precise, a little dry. Example: "That channel will take the lava straight to the mill. Dig here." Frostpunk-style advisor idea [K].
- **Village elder.** Role: sets stakes, reacts to outcomes, gives the campaign arc. Voice: proverb-flavoured and stubborn.
- **Villager types.** Digger (strong, slow), Runner (fast, carries messages), Mason (builds berms and dams), Carer (leads evacuation), Kid (cannot work, must be saved). Each has a name pool and one quirk so the debrief can say "Tomas, who always forgot his boots, made it".
- Barks and emotes are short and attached to actions: "On it!", "It's hot!", a worry emote when lava is in range, a cheer when an order completes.

### P1. Juice to add (keep each under 400 ms, add a reduce-motion setting)
Source: Jonasson and Purho; Nijman; Mini Motorways audio.
- Squash and stretch on placed structures; dust puffs when digging.
- Small screenshake and particles for charges; stronger, longer shake for the eruption.
- Number pops for cost and for villagers saved; a counter that ticks up at the debrief.
- Sound per action and per outcome; music that thickens as the eruption nears.
- Medal reveal with a stamped animation; a short camera pan to the saved family at the end.

### P2
- Colour-blind check of all hazard overlays; pattern fills.
- Heat-map toggle; replay of the eruption in the debrief with the damaged tiles highlighted.
- Analytics on where tutorial steps are abandoned (Apple recommends measuring retention across days).

## Not verified / gaps
- Per-game claims for Kingdom Rush, Mini Metro, Islanders, Dorfromantik, Plague Inc, Rebel Inc, Polytopia, Clash of Clans and Cities: Skylines mobile are from general knowledge, not primary sources.
- I did not read the GDC Into the Breach talk, the Bad North game-feel piece, or the Kodeco Ironhide interview. Frostpunk's advisor/narrator design lacks a primary source.
- Nijman's talk venue and date conflict across sources.
- Thumb-zone heatmaps: no primary source found.
