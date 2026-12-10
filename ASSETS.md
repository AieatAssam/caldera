# Generated UI art

All images in `public/ui/` (icons and character portraits) were **generated for this project** (CALDERA) with the
Codex CLI image generation (model `gpt-6.2-sol`), then post-processed for the web. They are original art, with no
third-party assets, and contain no text or logos. Manifest: `src/ui/assets.ts` (`ICONS`, `ICONS_SMALL`, `PORTRAITS`).
Check: `npx vitest run tests/assets.test.ts` (every file exists, is WebP, `public/ui` <= 2.5 MB).

## Style guide (used in every prompt)

Icons:

```
Icon of <subject>. Chunky isometric voxel low-poly game icon in the style of a voxel volcano island game. Clear bold silhouette readable at 32 px, simple big shapes, limited palette: warm lava orange (#f0a030), basalt grey, jungle green, sea blue, bone white. Soft top-left light, subtle shading. Single centred subject filling about 80 percent of the frame, square image. No text, no letters, no numbers, no logos, no border, no drop shadow. Background must be one plain flat solid pure magenta (#ff00ff) colour with nothing else in it.
```

Portraits:

```
Portrait, head-and-shoulders, friendly respectful low-poly voxel character style: <subject>. Facing slightly toward viewer, centred. Same palette (warm orange, basalt grey, jungle green, sea blue, bone white), soft top-left light, no text, no letters, no logos. Background must be one plain flat solid pure magenta (#ff00ff) colour with nothing else in it. Square image.
```

Palette: lava orange `#f0a030`, basalt grey, jungle green, sea blue, bone white. The flat magenta background is keyed out
to transparency.

## Generator

```
cd <outdir> && codex exec -m gpt-6.2-sol -s workspace-write --skip-git-repo-check "<prompt> Save it as <name>.png in the current directory. Reply with the file path only."
```

Up to 4 in parallel. Every image was inspected (also at 32 px) before being kept.

## Processing

Done in headless Chromium (Playwright, already a dev dependency; no ImageMagick or cwebp on the machine): key colour is
the average of the four image corners, soft alpha ramp on colour distance, magenta despill on all pixels, trim to the
subject, centre on a square canvas (6% padding for icons, 2% for portraits), step-halving downscale, WebP quality 0.85.

- `public/ui/icons/<name>.webp` 128x128, `<name>-64.webp` 64x64
- `public/ui/portraits/<character>-<mood>.webp` 256x256 (moods: calm, worried, cheering)

## Prompts per asset

Each prompt is the subject below inserted into the style template above (portraits: the character plus expression).

| Asset | Subject |
|---|---|
| icons/trench | a narrow trench channel dug into brown earth with a dark basalt floor, cutaway voxel block |
| icons/berm | a raised earth berm wall made of stacked voxel dirt blocks with a grassy top |
| icons/dam | a short concrete and basalt dam wall holding back a pool of blue water |
| icons/road | a short straight stretch of grey gravel road made of voxel blocks with a yellow centre line |
| icons/firebreak | a strip of bare cleared brown earth cutting through green voxel grass and bushes, a small axe leaning at its side |
| icons/charge | a bundle of three red dynamite sticks tied with twine and a short fuse with an orange spark |
| icons/pump | a chunky water pump with a grey pipe and a blue water spout |
| icons/evacuate | a small running villager figure heading towards a flag on a pole, voxel style |
| icons/pan | an open flat hand icon, voxel style, bone white and tan, as a pan or move tool |
| icons/drill | a drill rig with a tall derrick and a drill bit pointing down into the ground, yellow and grey |
| icons/excavator | a yellow voxel excavator digging machine with an arm and bucket |
| icons/bulldozer | a yellow voxel bulldozer with a front blade and tracks |
| icons/lava | a glowing orange lava flow stream running down dark basalt rock |
| icons/lahar | a thick brown mud flow carrying rocks pouring down a gully |
| icons/flood | rising blue flood water waves surrounding a small voxel house |
| icons/wildfire | bright flames burning a voxel bush and tree |
| icons/gas | toxic yellow-green gas fumes seeping from a ground vent, wispy cloud with a skull-free simple look |
| icons/ashfall | a grey ash cloud with falling grey flakes over a dusted voxel roof |
| icons/bomb | a glowing volcanic bomb, a round molten rock ball with a fiery tail falling diagonally |
| icons/quake | a cracked ground slab with a jagged crack through it and small flying rocks |
| icons/pdc | a fast racing grey-brown billowing pyroclastic flow cloud rolling down a slope |
| icons/blast | a sideways lateral volcano blast, an explosion bursting out of a mountain flank with rocks and orange fire |
| icons/rain | a grey rain cloud with blue raindrops falling |
| icons/night | a crescent moon with a few stars on a dark blue disc |
| icons/survey | a brass spyglass telescope, voxel style |
| icons/preparation | a hammer with a wooden handle and a steel head |
| icons/eruption | a voxel volcano erupting with orange lava fountain and grey ash plume |
| icons/villagers | a friendly small villager figure, head and body, standing, voxel style |
| icons/evacuated | a green safe flag on a pole planted in a grassy mound |
| icons/dead | a small respectful stone grave marker, a rounded headstone with a tiny flower, no text |
| icons/buildings | a small voxel village house with a red roof |
| icons/budget | a brown coin pouch tied with string with a gold coin beside it, no symbols or letters on the coin |
| icons/time | a wooden hourglass with sand running |
| icons/shelter | an earth-covered bunker shelter, a green grassy mound with a heavy door set in it |
| icons/medal-bronze | a round bronze medal on a short ribbon, with a star shape embossed |
| icons/medal-silver | a round silver medal on a short ribbon, with a star shape embossed |
| icons/medal-gold | a round gold medal on a short ribbon, with a star shape embossed |
| icons/badge | a shield-shaped achievement badge with a star in the middle, orange and basalt grey |
| icons/streak | a streak flame, a stylised bright orange flame with a yellow core |
| icons/rescue | a red and white lifebuoy ring |
| portraits/advisor-calm | a volcanologist advisor, a middle-aged woman with a yellow hard hat and an orange field vest, calm gentle neutral expression |
| portraits/advisor-worried | a volcanologist advisor, a middle-aged woman with a yellow hard hat and an orange field vest, worried anxious expression with raised eyebrows |
| portraits/advisor-cheering | a volcanologist advisor, a middle-aged woman with a yellow hard hat and an orange field vest, cheering joyful expression with an open smile and raised fist |
| portraits/elder-calm | a village elder, an elderly man with white hair and beard, a green woven shawl, calm gentle neutral expression |
| portraits/elder-worried | a village elder, an elderly man with white hair and beard, a green woven shawl, worried anxious expression with raised eyebrows |
| portraits/elder-cheering | a village elder, an elderly man with white hair and beard, a green woven shawl, cheering joyful expression with an open smile and raised fist |
| portraits/builder-calm | a young builder villager, a young person with a brown work cap and tool belt strap, calm gentle neutral expression |
| portraits/builder-worried | a young builder villager, a young person with a brown work cap and tool belt strap, worried anxious expression with raised eyebrows |
| portraits/builder-cheering | a young builder villager, a young person with a brown work cap and tool belt strap, cheering joyful expression with an open smile and raised fist |
| portraits/farmer-calm | a farmer, a middle-aged woman with a wide straw hat and green tunic, calm gentle neutral expression |
| portraits/farmer-worried | a farmer, a middle-aged woman with a wide straw hat and green tunic, worried anxious expression with raised eyebrows |
| portraits/farmer-cheering | a farmer, a middle-aged woman with a wide straw hat and green tunic, cheering joyful expression with an open smile and raised fist |
| portraits/child-calm | a village child with a round happy face and a tuft of black hair, simple blue shirt, calm gentle neutral expression |
| portraits/child-worried | a village child with a round happy face and a tuft of black hair, simple blue shirt, worried anxious expression with raised eyebrows |
| portraits/child-cheering | a village child with a round happy face and a tuft of black hair, simple blue shirt, cheering joyful expression with an open smile and raised fist |
| portraits/firefighter-calm | a firefighter runner, a person with a red helmet and grey reflective jacket, calm gentle neutral expression |
| portraits/firefighter-worried | a firefighter runner, a person with a red helmet and grey reflective jacket, worried anxious expression with raised eyebrows |
| portraits/firefighter-cheering | a firefighter runner, a person with a red helmet and grey reflective jacket, cheering joyful expression with an open smile and raised fist |
