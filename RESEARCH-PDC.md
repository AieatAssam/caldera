# CALDERA: PDCs, blasts and related phenomena as cellular rules

Verification key. **[V]** = seen in a source this session (search snippet or page). **[M]** = from the author's recall of the literature, not re-checked; treat as approximate. **[?]** = uncertain or sources disagree. **[UNVERIFIED]** = a second verification pass (see end log) tried and could not confirm it; treat as design guess. Second pass could read only abstracts/snippets (publisher full texts, USGS PP 1250, Science/Nature were 403 or binary), so [V] below means abstract/snippet-level confirmation. Several pages (USGS GIP, Nature SR, Lube 2020 full text) could not be fetched (403/redirect/binary), so many primary numbers are [M]. Check before quoting externally. No citation below was invented; where I could not confirm a specific figure in a named paper I say so.

## 0. Scale warning for the design
128x128 cells at ~4 m is ~0.5 km square; 56 cells high is ~220 m. Real PDC run-outs are 5-30 km. So run-out must be **compressed** (energy-line H/L applied to the in-game relief, not real km), and speed in cells/tick has to be tamed: a 100 m/s surge is 25 cells/s, i.e. it crosses the map in ~5 s. Recommend treating real-time speed as a design knob, not a physical constant.

## 1. Phenomena

### 1.1 Pyroclastic density currents (generic)
- Definition: ground-hugging, gravity-driven, hot gas-particle mixtures; span a continuum from dense granular "flows" to dilute turbulent "surges" (Branney & Kokelaar 2002; Dufek 2016, https://www.annualreviews.org/content/journals/10.1146/annurev-fluid-122414-034252 [V that the paper exists]).
- Lube et al. 2020 (Nat Rev Earth Environ 1:348-365, https://doi.org/10.1038/s43017-020-0064-8): speeds of hundreds of m/s, reaching tens to hundreds of km; PDCs cause more than a third of volcanic fatalities globally [V, from abstract snippet].
- Typical numbers [UNVERIFIED, not checked in pass 2]: dense block-and-ash/pumice flows 10-50 m/s (up to ~100 km/h); dilute surges 30-100+ m/s; temperatures 200-700 C (juvenile flows hotter, BAF from dome rock 400-800 C [?]); dilute current bulk density ~1-10 kg/m3 (particle concentration <~1 vol%), dense basal flow ~500-1500 kg/m3.
- Triggers: (a) column collapse (Plinian/Vulcanian), (b) dome/lava-front collapse (block-and-ash), (c) lateral blast after sector collapse, (d) boiling-over/fountain collapse. Pinatubo 1991 and Soufriere Hills 1996-97 are the standard CA test cases (Crisci/Avolio, see 5) [V]. Andrews & Manga 2011 is Geology 39(12):1099-1102, doi:10.1130/G32226.1 [V, Crossref record].
- Stopping/deflection: topography. Dense basal flow is confined to valleys; dilute surge detaches, overtops ridges, and lifts off as co-PDC plume when buoyancy reverses (Andrews & Manga 2011, Geology 39:1099-1102 [V]). Water: flowing into water causes explosive steam generation and surges (Soufriere Hills seawater entry) [M].

### 1.2 Block-and-ash flows (dome collapse)
- Mechanism: gravitational or explosive failure of an oversteepened dome; dense basal avalanche with an overriding ash-cloud surge.
- Unzen 1991: 3 June 1991, 43 dead or missing (incl. 3 volcanologists, 16 media, 12 firefighters) [V, Wikipedia pointer to Yamamoto, Takarada & Suto 1993, Bull Volcanol 55:166, doi:10.1007/BF00301514]. The 16:08 flow followed the Mizunashi valley ~3.2 km, its surge left the valley, hit Kita-Kamikoba (~4 km) and stopped ~4.5-5 km from the dome (sources vary 4.5 vs ~5 km) [V, pointer only]. No measured speed found; the ~100 km/h figure is generic [?]. Overspill/decoupling attributed to Fujii & Nakada 1999 [UNVERIFIED, not re-checked]. Merapi 2010: valley-confined PDCs reached ~15.5 km while the 5 Nov paroxysmal PDC reached ~8.4 km [V from abstract summary of Komorowski et al. 2013, JVGR 261, not read directly]; dynamic pressure >15 kPa more than 6 km from source, attenuating over <1 km at run-out ends [V, Jenkins et al. 2013, JVGR 261:316-329, https://research-information.bris.ac.uk/en/publications/the-merapi-2010-eruption-an-interdisciplinary-impact-assessment-m/]. Death toll: 341 (USGS) to 353 (3 Dec count, Wikipedia pointer) [V, range], nearly 350,000 evacuated [V, USGS]. Note the earlier draft's link to Springer s00445-013-0765-7 for Jenkins is wrong: that DOI is Douillet et al. 2013 on Tungurahua.
- H/L (Heim coefficient): overall PDC range 0.05 (very mobile) to 0.5 (low mobility) [V, USF energy-cone tool page, citing Sheridan and students c.1982]. Malin & Sheridan 1982 is Science 217:637-640 (energy-line hazard maps, tested on MSH 1980) [V]. Block-and-ash ~0.2-0.3 is [UNVERIFIED]. IMPORTANT: Hayashi & Self 1992 (JGR 97:9063-9071, doi:10.1029/92JB00173) compiled 15 PDC, 40 volcanic and 34 non-volcanic avalanche deposits; PDC and volcanic debris-avalanche H/L-vs-volume regressions are statistically indistinguishable, H/L falls with volume, and some PFs have H/L as low as ~0.2 [V, abstract]. So H/L is a function of volume, not a per-type constant; scale mu by volume/size in the game.
- Duration of a given event: tens of seconds to minutes; repeated pulses over days.

### 1.3 Column-collapse flows (ignimbrite-forming)
- Mechanism: column exceeds ability to entrain air, collapses, fountain feeds radial currents. Large volumes spread nearly radially and surmount big relief; H/L as low as ~0.05-0.1 for large pumice flows [UNVERIFIED; 0.05 lower bound of PDC range supported above, large-ignimbrite 0.05-0.1 not].
- Typically hotter (300-600 C) and longer-lived (minutes to hours). Pinatubo run-out to ~16 km [UNVERIFIED].

### 1.4 Dilute surges and base surges
- Mechanism: turbulent, low-concentration, rapidly moving. Base surges are phreatomagmatic ring currents around the vent. Dynamic pressure is modest (0.5*rho*v^2 with rho~3, v~50 gives ~4 kPa) but temperature and thin duration are lethal. Montserrat 25 June 1997: 19 dead; at the periphery of the largest surge temperatures stayed 300-400 C although dynamic pressure and velocity were low, killing seven [V, abstract snippets, Loughlin/Cole-era papers; not Baxter]. Merapi 2010 surges overspilled valleys [V via Jenkins 2013 above].
- Merapi burn patients: 106 patients in 1994 and 2010, one third survived, 35 had >80% TBSA burns of whom only one survived, suspected inhalation injury in 40-79% group (Baxter et al. 2017, Burns, DOI 10.1016/j.burns.2017.01.025) [V from search summary]. Temperature values not confirmed in my retrieval [?].

### 1.5 Lateral (directed) blast, Mount St. Helens 18 May 1980
- Trigger: M~5.1 earthquake at 08:32 PDT (Kieffer 1981 abstract confirms 08:32 and north-slope failure [V]) causes slide of the north flank; sudden unloading depressurises the cryptodome and shallow hydrothermal system, producing a laterally directed explosion [M; USGS GIP "lateral blast" page 403'd].
- Speed: initial ~220 mph (~100 m/s) rising to ~670 mph (~300 m/s) [V, USGS GIP lateral blast page via search snippet and NPS https://www.nps.gov/subjects/volcanoes/blasts.htm]; a USGS fact sheet gives only 'at least 300 mph' (~135 m/s) [V]. The ~235 m/s figure is [UNVERIFIED]. Kieffer 1981 (Nature 291:568, https://www.nature.com/articles/291568a0; also https://pubs.usgs.gov/publication/70011854) modelled it as a supersonic-to-subsonic overexpanded jet with a Mach-disk shock near 11 km and a blast-zone limit ~20-25 km [V from snippet].
- Extent: area ~550 km2 within minutes, max distance 28 km (Crandell & Hoblitt) [V]; USGS GIP ~230 sq mi (~600 km2) [V]; Kieffer ~500 km2 [V]; devastated sector ~30 km W-E and >20 km north of old summit [V, USGS page via snippet]. Direct-blast zone ~8 mi (~13 km) radius, outer "seared"/standing-dead zone where trees stand but are scorched [V]. A middle "channelled" zone where flow was topographically controlled is in the standard description but I could not confirm the term in this session [M].
- Temperature ~350 C near source declining outward [UNVERIFIED]. Tree blowdown: trees flattened radially pointing away from the volcano in the direct zone; ridges produced sheltered areas where trees survived, valleys channelled and accelerated the flow [M].
- Related: Esposti Ongaro et al. 2011 numerical models; Belousov et al. 2007 review for Bezymianny-type directed blasts [M, titles not checked].

### 1.6 Phreatic and phreatomagmatic explosions, ballistics
- Mechanism: flashing of groundwater/hydrothermal fluid; little or no warning (Ontake 27 Sept 2014: 58 dead plus 5 missing = 63; Oikawa et al. 2016 EPS 68:79 count 64 incl. missing [V, snippets]).
- Ontake 2014 ballistics: mean landing energy order 10^4 J (Tsunematsu et al. 2016, EPS 68:88, doi:10.1186/s40623-016-0463-8) [V, abstract]. Ejection speed 145-185 m/s for 20 cm blocks, Cd 0.62-1.01, is attributed to Takarada et al. 2016 EPS (doi:10.1186/s40623-016-0548-4) not Tsunematsu [V, snippet]; Kaneko et al. 2016 (aerial survey) summary gives craters to ~950 m and max initial speed ~111 m/s [V, secondary summary]; the sources disagree, use ~100-185 m/s. Te Maari 2012: thousands of blocks, mean ~200 m/s per a secondary summary [UNVERIFIED in pass 2]; Fitzgerald et al. 2014 is the Te Maari ballistic-hazard paper, not Ruapehu [V]. Penetration of a metal roof needs ~400-1000 J; VEI 2-4 blocks carry up to ~10^6 J [V].
- Range typically 1-3 km; ballistic range limited by drag (Biass et al. 2016 hazard maps [M, not fetched]).
- Counters: roofs (reinforced), shelters, distance, small projectile ->  trajectory, not terrain.

### 1.7 Jokulhlaup / glacial outburst, lahars
- Mechanism: melt of ice by eruption heat (or PDC over snow) releasing water. Nevado del Ruiz 1985: PDC melted summit ice, lahars killed ~23,000 at Armero [M, not re-checked]. Grimsvotn 1996 (Gjalp eruption Sept 1996, flood 5 Nov): peak ~45,000 m3/s from a field update (field forecast had been 20-30,000), roughly 10-15,000 m3/s above the 1934 and 1938 floods; lake level fell ~165 m; flood lasted ~1 day, vs 2-3 weeks for normal floods [V, geo.mtu.edu NVI update and J. Glaciol. abstract snippets; Bjornsson's own paper not read; no 50,000 or 3.2 km3 figure found]. Katla 1918 an order of magnitude more [UNVERIFIED].
- Flows follow valleys, overtop low banks, bury and carry debris at 5-15 m/s; arrive tens of minutes after trigger. Existing MUD/WATER rules cover it; new feature is the trigger from hot flow + ICE cells.

### 1.8 Limnic CO2 and fumes
- Lake Nyos 21 Aug 1986: at least 1,700 dead (Kling et al. 1987, Science 236:169-175 [V, abstract]); 1,746 people and ~3,500 livestock within ~25 km (Wikipedia pointer; livestock counts vary 3,000-8,000) [V, secondary]. CO2 is ~1.5x air density at STP (physical constant, [V]). Cloud initially ~28 m/s (~100 km/h) [V, NASA/Wikipedia, secondary; Kling full text unreadable]. Released CO2 estimates span 0.12-1.2 km3 at STP across authors [V, secondary]; mass quoted 0.1-1.6 Mt. CO2 pools in depressions, displaces oxygen, no heat. FUMES (heavy gas) already exists; add a lake-overturn release.

### 1.9 Co-ignimbrite ash and secondary fires
- Co-PDC plume: fine ash elutriated from the top of the current, buoyant lift-off when the bulk density falls below air (Andrews & Manga 2011 [V]; talc-powder lab experiments, lower Re than natural PDCs). Deposits: thick ponded dense-flow deposit in valleys; thin sheet surge deposits on interfluves; fine ash fallout downwind.
- Hot ash (200-400 C) ignites dry wood/leaf; Pelee and Pompeii burn evidence [M].

## 2. Scaling laws for a CA

### 2.1 Energy line / cone
Sheridan 1979 [UNVERIFIED] and Malin & Sheridan 1982 (Science 217:637, energy cone, [V]): a flow starting at height H above a point at horizontal distance L satisfies the line H - mu*L = v^2/(2g), with mu = Heim coefficient = H/L of the deposit footprint. Ranges [UNVERIFIED per type; overall 0.05-0.5 is V and H/L declines with volume per Hayashi & Self 1992]: block-and-ash 0.2-0.3, small pumice flows ~0.1-0.2, large ignimbrite 0.05-0.1, surges/blast comparable or lower (overriding relief). In a CA: carry energy E=v^2/2g per column, subtract mu*dx per cell moved plus a friction term, stop when E<0 or thickness below a threshold (this is the core of the Crisci PYR rule, which uses "energy losses" and "displacement between cell pairs" [V]).

### 2.2 Topographic blocking (densimetric Froude)
- g' = g*(rho_c - rho_a)/rho_a; Fr = U / sqrt(g' h) (von Karman front relation; Fr of order 1, estimates 0.7-1.4 [V, overview]). Huppert & Simpson 1980 (JFM 99:785-799, doi:10.1017/S0022112080000894) [V]: slumping phase lasts until current/ambient depth ratio < ~0.075, then inertial, then viscous phase. Fr = 1.19 for deep ambient (h/H<0.075) is [M, snippet-level support only]; Benjamin 1968 energy-conserving front gives sqrt(2) [V, secondary]. For a surge rho_c/rho_a ~3-10 so g' ~ 2-9 g.
- Rule of thumb (Andrews & Manga 2011, Geology, lab-scale and dynamically scaled): runout is not significantly reduced by barriers lower than about 1.5x the current thickness [V from search summary]; taller barriers block, with liftoff forming plumes above the obstacle and possibly reversing flow [V]. For design use: barrier crossed if h_barrier < max(1.5*h_current, k*U^2/(2 g')) where k~0.3-1 is a tunable efficiency [M, my synthesis; ?].
- Dense basal flow: confined by channel; overspill when flow depth plus superelevation exceed bank height; superelevation dh ~ U^2 w / (g R) around bends (the standard debris-flow formula) [M]. Fujii & Nakada 1999 documented overspill at Unzen [M].
- Surge "decoupling": the dilute upper cloud separates from the dense basal avalanche at bends or steps because its inertia and buoyancy let it continue straight and up while the dense part follows the channel; the detached surge deposits on interfluves and kills there [M; Fujii & Nakada 1999; Jenkins 2013].

### 2.3 Dynamic pressure and damage
P = 0.5*rho*v^2 (the quantity engineering papers use). Examples: dilute surge rho 3, v 50 -> 3.75 kPa; blast rho 3-10, v 150-250 -> 35-300 kPa near field [computed from [M] inputs, ?]; dense flow rho 1000, v 10 -> 50 kPa.
Thresholds [V via search summaries; original engineering tables not read]: <1 kPa minimal damage; 1-5 kPa masonry buildings can be damaged or collapse; >5 kPa significant damage; a building withstands moderate pressure (1-5 kPa) but is more vulnerable once windows/doors fail and hot gas enters. Jenkins 2013: >15 kPa at 6 km at Merapi, totalling destruction [V]. Spence, Baxter & Zuccaro 2004, JVGR 133:321-343, doi:10.1016/S0377-0273(03)00405-0, 'Building vulnerability and human casualty estimation for a pyroclastic flow: a model and its application to Vesuvius' [V, Crossref]; it is NOT in Bull Volcanol, and the Springer link s00445-003-0282-1 previously given is Nunziante et al. 2003, Bull Volcanol 65:547-561 (structural inverse analysis of Vesuvian towns; the 1-5 kPa masonry collapse figure likely comes from there [?]). Spence 2004's kPa table not confirmed [UNVERIFIED]; a later source says the pressure-based damage scale was devised by Baxter et al. 2005 [?]. Valentine 1998, JVGR 87:117-140, 'Damage to structures by pyroclastic flows and surges, inferred from nuclear weapons effects' [V, abstract]: dynamic pressure depends on bulk density and velocity, spans ~0.1 to 10^4 kPa over plausible values, with probabilistic damage tables for windows, walls, framing and whole structures from nuclear-test data (tables not read).
Suggested game bands (design values, [M]): 1 kPa glass/windows, 3 kPa roofs and light timber walls, 5 kPa unreinforced masonry heavy damage, 15 kPa most buildings destroyed, 30+ kPa all.

### 2.4 Human survivability
Dilute surge casualties are mostly from burns and inhalation of hot ash; Baxter et al. 2017 [V above]. Baxter 1990, Bull Volcanol 52:532-544 ('Medical effects of volcanic eruptions II'): most eruption deaths excluding famine and tsunami are from PDCs and lahars; PDC injury death:injury ratio ~10:1 among exposed [V, abstract/secondary]. Herculaneum surge ~500 C on the beach (Nature 2001, doi:10.1038/35071167) [V, secondary]; Pompeii 200-400 C [UNVERIFIED]. Montserrat 1997: 300-400 C at surge periphery killed 7 despite low pressure [V]. Game rule: lethal in any cell with hot-ash concentration above threshold (even a few seconds) unless inside sealed shelter; open air ~ >150 C death; building shells give partial protection until door/window fails (NHESS note [V]).

### 2.5 Deposits
Dense flows: thick valley-ponded deposits, fill channels (reduce channel capacity for following flows, a classic cause of overspill). Surges: thin veneer, cm to dm, thickest in lee hollows. Co-PDC ash: fall downwind (tie to existing ASH rule).

## 3. Lateral blast specifics (for a rule set)
- Pressure/velocity decay with distance; near-field supersonic then subsonic; internal zone structure by distance: direct (destroys everything, ~half range), channelled/transitional (terrain-controlled), seared (scorches, light damage) [V for direct/seared; channelled M].
- Direction: radially out of the sector-collapse scar, ~180 degrees wide, tree fall indicates flow direction; ridges shadow lee sides only when higher than the current thickness, and a shadow zone exists immediately behind a tall ridge until the current reattaches [M].
- Run-out: 28 km, 550-600 km2 [V]; area within a few minutes [V]. Duration of front passage in a given place: tens of seconds.
- Trigger rule: precursor deformation (bulge) then flank failure; USGS recorded bulge growth ~1.5 m/day [M, ?]. Gameplay: monitor/tilt signal then a single directional event.

## 4. Mitigation (reality vs game)
- Works: distance and evacuation, early (Merapi 2010 evacuation of nearly 350,000 reduced deaths [V, USGS], extending the zone from 15 to 20 km is credited with saving thousands [V, USGS]; 341-353 died [V]; 'many inside the 10-km zone' and 5/7 km figures [UNVERIFIED]); Sabo/check dams and sediment-retention structures for lahars and dense flows in Japan (Unzen, Sakurajima) [M]; deflection/training walls guide dense basal flows away from villages [M]; reinforced bunkers: Merapi's Kaliadem bunker (14 June 2006): two volunteers died; the PDC buried the bunker, rescuers measured ~300 C, one body at the entrance and one inside [V, NASA/vulkane.net/detik]. NASA says bunkers were not designed to withstand that heat; the 'entry design' cause is [UNVERIFIED]; Sakurajima shelters protect against ballistics [M].
- Does not work: walls/berms against dilute surges and blast (overridden, h < 1.5 h_current [V]); trenches against surges (they cross them); open-air shelter.
- Water: pools and ponds do not stop PDC and cause steam explosions on contact [M].
- Fire breaks: stop secondary ignition, not the PDC.

## 5. CA approximations in the literature, and for a 4 m grid
- PYR (Crisci, Di Gregorio, Spataro, Rongo 2003/2005; Springer ICCS, https://rd.springer.com/content/pdf/10.1007/3-540-44860-8_34.pdf; https://www.irpi.cnr.it/publication/surface-flows-modeling_-cellular-automata-simulation-of-lava-debris-and-pyroclastic-flows): minimal 2D CA, empirical energy losses, material displacement between cell pairs, tested on Pinatubo 1991, hex-tessellation PYR-hex (Avolio), PYR2 on Pinatubo and Soufriere Hills 1996 [V]. SCIARA/MAGFLOW are the lava counterparts [M]. Continuum alternatives: TITAN2D (depth-averaged Coulomb), VolcFlow, box models (Huppert & Simpson 1980; Dade & Huppert 1996) giving front position x ~ t^(2/3) for constant-volume planar currents and r ~ t^(1/2) for axisymmetric currents in the inertial regime [M, standard result from Huppert & Simpson 1980, which does give distance-time laws for 2D and axisymmetric, [V abstract]; exponents not seen]. Dade & Huppert 1996 [UNVERIFIED].
- Recommended game CA (my synthesis):
  1. Keep PDC as a 2D layer (thickness h, energy E, temperature T, concentration c, direction) over the heightmap, not as voxel gas; render as voxels from h.
  2. Each tick, move mass to downhill/forward neighbours weighted by E; subtract mu*dx and drag; sub-step so no cell is crossed per sub-step.
  3. Two layers: dense (follows steepest descent, confined) and dilute (follows momentum, can cross terrain if height < h_surge*1.5 + efficiency*v^2/2g').
  4. Detach rule: at a bend or step, a fraction of dense mass converts to dilute (decoupling).
  5. Blast: a directional ray/cone with a decay profile and a terrain-shadow test; no iteration over ticks required.
  6. Ballistics: parabolic sampling, deterministic via seeded RNG; 400-1000 J roof penetration thresholds [V].
  7. Determinism: all fixed-point/integer math, fixed neighbour order and seeded RNG per tick.

## 6. Ranking for distinct gameplay
1. Dilute surge/lateral blast, counter is distance and sealed shelters not walls (momentum overrides relief up to ~1.5 h); evacuation timing. [V on blocking, M otherwise]
2. Block-and-ash dense flow, counter is channel engineering: deflection walls, check dams that fill and overflow, with superelevation at bends.
3. Ballistics from phreatic explosions, counter is roofs/bunkers and spacing; no terrain counter (energy 400-1000 J roof threshold [V]).
4. Jokulhlaup/lahar-triggered by hot flow on ICE, counter is dams/spillways and pumps (existing rules, new trigger).
5. CO2 limnic release, counter is high ground / ventilation; pools in depressions, no heat (Nyos [M]).
6. Co-PDC ash and secondary fires, counter is firebreaks and roof loading.

## Open items to verify before use
Merapi/Unzen death and speed figures, lethal-temperature thresholds, exact kPa tables (Spence 2004, Valentine 1998, Jenkins 2013), Heim coefficient ranges (Malin & Sheridan 1982), Kieffer's speed profile, Ruiz numbers, Dade & Huppert exponents, per-type Heim ranges, Hoblitt/Moore & Sisson zone details (PP 1250 403'd), Gueugneau 2017/2021 details, Spence 2004 kPa table, Grimsvotn volume (Bjornsson).

## Verification log (pass 2)
Method: WebSearch abstract snippets plus Crossref; publisher/USGS full texts mostly 403, redirected or binary. Nothing was verified from a full text.
- Corrected citation: Spence et al. 2004 is JVGR 133:321-343 (Spence, Baxter, Zuccaro), not Bull Volcanol; the Springer DOI previously attached is Nunziante et al. 2003. Jenkins 2013 link now JVGR 261:316-329 (Springer s00445-013-0765-7 is Tungurahua, unrelated).
- Corrected concept: Heim H/L is volume-dependent (Hayashi & Self 1992); PDC and volcanic debris avalanche trends indistinguishable. Overall PDC range 0.05-0.5 verified; per-type values unverified.
- Andrews & Manga 2011: confirmed Geology 39(12):1099-1102; barrier <1.5x current thickness does not reduce runout, liftoff over barriers, possible flow reversal; lab talc-air experiments. Froude-based barrier formula remains my synthesis. Gueugneau et al. 2017 (JGR, DOIs 10.1002/2017JB013981 / 2017JB014013) and 2021 overspill paper: existence indicated by secondary source only, criterion not read.
- Ontake: 145-185 m/s reassigned to Takarada et al. 2016; Tsunematsu 10^4 J confirmed; Kaneko 111 m/s conflicts; toll 58+5 missing.
- Grimsvotn 1996 45,000 m3/s confirmed (field update); no 50,000 or 3.2 km3 figure found; Katla unverified.
- Nyos: 1,700+ (Kling 1987) confirmed; 1,746/3,500 livestock secondary; speed ~28 m/s secondary; volume range 0.12-1.2 km3.
- MSH: speed 100 to 300 m/s, 550-600 km2, 28 km confirmed at USGS/NPS snippet level; Hoblitt/Moore & Sisson not read, zone distances not confirmed.
- Unzen 43 dead or missing; run-out 3.2 to ~5 km varies by source. Merapi 2010 toll 341-353 (not a flat 350); run-outs 15.5 km valley PDCs vs 8.4 km paroxysm.
- Kaliadem bunker: cause was heat/burial, 'entry design' unverified. Valentine 1998 confirmed JVGR 87:117-140.
- Huppert & Simpson 1980 slumping threshold 0.075 confirmed; Fr 1.19 and t^(2/3) not confirmed from text; axisymmetric exponent is 1/2, planar 2/3 (from memory).
- Not attempted/unconfirmed: Baxter 2017 temperatures, Dade & Huppert 1996, Pinatubo 16 km, Te Maari speeds, Ruiz toll, Kieffer Mach-disk 11 km.
