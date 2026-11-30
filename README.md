# Baton Rouge Flood Simulator — web edition (self‑hosting copy)

This folder is the complete web app: open `index.html` through any static web server.

    cd this-folder
    python3 -m http.server 8000      # then open http://localhost:8000

It loads three.js from cdn.jsdelivr.net, so the computer needs internet access (or copy three.js locally and edit the import map in index.html).

## What's in the scene
- **3D streets** from OpenStreetMap with asphalt, lane markings and kerbs (Streets button toggles them).
- **Real bridges** at their OpenStreetMap locations (the I‑12 viaduct over North Branch Ward Creek, the Huey P. Long Bridge
  over the Mississippi, and every creek crossing): deck, parapets and piers. Deck heights are anchored where the bridge
  meets the road and interpolated across multi‑piece spans. Vehicles on a bridge only stall if the water rises over the deck.
  Click a bridge for its name, what it crosses and how far the water is below the deck.
- **People** (Quaternius, CC0) walk around their homes, wave for help when stranded, tread water in deep water, and lie
  still if they drown. **Vehicles** (Kenney Car Kit, CC0): sedans, SUVs, vans, pickups, taxis, police, delivery trucks,
  ambulances and fire engines.
- **Rescue mission**: press the button any time. The helicopter stands by and the mission (and its score clock) starts
  at the first SOS; until then the storm runs at full speed. If people already need help, it starts at once. The score
  sits inside the clock card in the corner so it never covers the view.

## Landscape, trees and buildings
- **Imagery**: USDA NAIP 2025 aerial photo at 0.6 m (Microsoft Planetary Computer), shipped as a sharper base map plus a
  4 × 4 grid of 0.86 m tiles that load automatically for the area near the camera. A fine detail texture is added close up.
- **Trees and shrubs at their measured size**: every tree top comes from the Meta/WRI 1 m global canopy height map
  (satellite-derived, calibrated with airborne lidar; typical error a few metres). Each tree gets its measured height and a crown
  width from the outline of its crown in that map; low vegetation between 0.8 and 3.5 m (shrubs, hedges, young trees) is drawn
  separately. Crown colours come from the 2025 photo. Species are a rough guess (broadleaf by default, pines from dark narrow
  crowns, bald cypress near the creeks). Spikes over 38 m (towers, power lines) are removed.
- **Scale**: the default vertical exaggeration is now 2×, at which buildings, trees and shrubs are drawn at their true measured
  height. Higher settings stretch the terrain and draw buildings, trees and shrubs taller by the same factor (half the
  exaggeration), so their heights still compare correctly with each other.
- **Buildings**: roofs are the real roofs cut from the 2025 aerial photo; walls use a facade (brick, siding, stucco, glass office,
  storefront, metal warehouse, school/church, hospital, parking garage…) chosen from the building's use in Overture Maps.
  Walls are representative, not photographs of each building.
- **Click a building** for its name, street address, use, businesses or institutions inside it, height and floors, footprint,
  roof and wall details where mapped, ground elevation, FEMA flood zone, live and peak flood depth at the door, when it first
  flooded, and the ambulance time from the nearest ER (and the detour or cut-off during the storm). Sources: Overture Maps
  buildings, addresses and places (from OpenStreetMap, Microsoft, Esri Community Maps and others).

## Road markings, traffic signals and signs
- **Terrain**: near the camera the ground is the USGS 3DEP 5 m lidar surface (ditches, banks and embankments), draped with the
  2025 aerial photo; farther away the 10 m model is used.
- **Traffic signals** at every signal mapped in OpenStreetMap: a pole and mast arm on the far-right corner of each approach,
  with one signal head per inbound lane. Phases cycle (green 26 s, yellow 4 s, all-red 2 s per direction).
- **Signs** (MUTCD styling): stop and yield signs where OSM maps them, plus inferred stop signs where a local street meets a larger
  road with no mapped control; speed-limit signs every ~600 m on roads with a mapped speed limit; one-way signs; pedestrian
  crossing signs at marked mid-block crosswalks; railroad crossbucks and advance warning signs at level crossings; and the signs
  individually mapped in OSM (no-turn, lane-use, do not enter, no turn on red, signal ahead, low clearance, school, exit…).
  Green street-name blades at signalized and stop-controlled intersections.
- **Pavement markings**: lane lines and centre lines on the streets, plus stop bars, zebra crosswalks and lane arrows at signals,
  stop bars at stop signs, marked mid-block crosswalks, and RXR markings before railroad crossings.
- Arrows and inferred signs are a reasonable reconstruction, not a survey of each intersection. *Streets* toggles all of it.

## Sound
- A procedural soundscape (Web Audio, no sound files): rain patter and roar that follow the radar rain rate, thunder in heavy
  rain, rushing floodwater around the point you look at, traffic and the nearest car's engine and tyres, splashes from cars
  driving through water, horns from drivers stuck at the water, ambulance wail and high-water fire-truck yelp on calls, the
  rescue helicopter's rotor and turbine, boat outboards, and people calling for help ("help!", "over here!", and screams from
  people in danger or being swept away), synthesised with formant filters in men's, women's and children's voices.
- The rain stops exactly when the radar (or design storm) rain stops; afterwards you hear only the water, traffic on wet roads
  for a minute, and everything else. Rushing floodwater is a low surging rumble, distinct from rain.
- **Lightning** in heavy rain (over 0.5″/h): cloud‑to‑ground strikes near the view, a jagged bolt with forks and a glow, and a
  flickering flash that lights the sky and the scene. Thunder follows after the light by distance ÷ 343 m/s: a sharp crack for
  close strikes, a long low rumble for distant ones. Strikes are more frequent in heavier rain and are mirrored on CAVE walls.
- Sounds are placed left/right by where they are on screen and get quieter and duller with distance relative to the view, so the
  overview is mostly rain and a zoomed-in street brings up its cars, sirens and voices. Browsers start audio at your first click
  or key press; *Sound* in the map tools turns it off and on (remembered). CAVE wall windows stay silent; sound comes from the
  control window.

## Rescue mission options
- Pressing *Rescue mission* asks whether the ambulances, fire trucks and boats should keep rescuing people while you fly, or
  pause (hold where they are) so every rescue is yours; they resume when the mission ends.
- The map key now sits above the layer bar so the two never overlap; click its title to fold it away.

## Playback speed
- **Default 90× (1.5 minutes of storm per second)**: the 3-day 2021 replay plays in about 48 minutes.
  *Playback speed* (under the storm settings) offers real time (1 s = 1 s), 10×, 60× (1 min per second), 90×, 300×, 900×, 3600× (1 hour per second) and
  *As fast as the computer can* (a 3-day run in about 6–8 minutes). It can be changed at any time during a run; the rescue
  mission still runs at 100× and returns to your chosen speed when it ends.
- People, cars, crews and boats move at their real speeds in model time (cars 15–65 mph by road type, people walking ~3 mph,
  boats ~8 knots), so at real time they move as they would on the day. At high speeds through-traffic is capped at a legible
  on-screen speed; the rescue timing still follows model time.

## People, traffic, rescue and damage
- **More agents**: about 900 residents, 700 moving cars and 450 cars parked along residential streets (fewer on phones).
- **How people react** (flood-behaviour studies): most shelter at home and only call for help when water comes in; about a quarter
  leave early on foot for the nearest higher ground (≥1 m higher, outside the FEMA zone); heavy rain sends most people indoors;
  a minority of sightseers walk to the water's edge to watch, and some wade in. People in fast, deep water (hazard rating
  d·(v+0.5) ≥ 1.25) can be knocked over and swept away; those swept may catch hold of something or drown.
- **Drivers**: most stop or turn around when they see water across the road ("turn around, don't drown"), some wait for it to go
  down, and a few drive in. Cars stall at 1 ft and float away in 2 ft of moving water; drivers of stalled cars climb onto the roof
  or wade out, and those swept away go with the car. Parked cars flood in place.
- **After the water recedes**: once the water at a person is under 4″ and slow for 15 model minutes, stranded people walk out or
  go home; evacuees and people taken to shelters return once their home has been dry for a while after the storm; stalled cars
  that stood in under 18″ of water restart and drive on, deeper‑flooded cars are written off; parked cars' owners drive off again.
- **Rescue**: ambulances (2 per ER, can drive through 1 ft) and high‑water fire trucks (2 per station, 2 ft) are dispatched to the
  most urgent reachable person, load everyone stranded nearby (2 and 6 seats) and take them back to base. Volunteer and fire
  boats ("Cajun Navy") arrive from about 30 minutes after the first call, one more every 20 minutes up to 10; they launch from
  the nearest dry road and pick up people in deep water, people swept away and anyone a truck couldn't reach. Everything moves at
  realistic speeds in model time even when the model runs fast.
- **Counts**: people stranded or in the water, rescued by road / boat / air, killed / swept away, vehicles stalled / swept, and a
  line on how people are reacting (sheltering, evacuated, walked out, home again; drivers turned around, drove in, waiting,
  abandoned, restarted; crews and boats on calls).
- **Damage**: buildings damaged (and major, ≥2 ft above the floor) and the estimated cost of buildings, contents and the
  simulated vehicles. Building damage uses the USACE EGM 04‑01 generic depth–damage curves (one‑ or two‑storey, no basement) at
  the peak depth above a slab first floor (1 ft above ground; 1.5 ft public buildings), on a replacement value from footprint,
  floors and use (≈$130/sq ft homes, $150 businesses, $220 public, $45 sheds; 2021); businesses take 60% of the structure curve.
  Vehicles: 30% of a $22,000 car at 1 ft, 60% at 18″, total at 2 ft or swept. Click a building for its own estimate.
  These are rough planning estimates, not insurance values.

## After the rain: how the flood recedes
- **Runs past the storm.** The 2021 replay now uses **3 days of hourly MRMS radar rain** (May 17 4 PM to May 20 4 PM): the main storm,
  the dry spell, and the next round of storms on May 20. Design storms run the storm plus up to 3 days. With *Keep running after
  the rain until the flood recedes* ticked (default), the run stops by itself once streets, doors, crossings, creeks and gauges have
  come back; untick it to run the full 3 days.
- **Recession physics** (sim.js): ponded water soaks into saturated pervious ground at the soil's steady rate (≈4 mm/h normal ground,
  1.5 mm/h already soaked, 6.6 mm/h dry); open water evaporates (4.5 mm/day, late May); roadside ditches and culverts too small for the
  30 m grid drain off-street cells at half the storm-drain rate whenever the creek outfall is low enough; soils regain storage in dry
  spells (continuous SCS); and 20% of the soaked-in water seeps back to the creeks through a linear reservoir (k = 20 h), on the grid
  and in the upstream inflows. That slow flow is what keeps the creeks up for a day or two, as the USGS gauges show.
- **After the rain panel**: a chart of buildings ≥1 ft, road under ≥1 ft, standing water and creeks out of banks as a share of their
  peak, and a timeline: rain stopped; peaks; 90% of flooded road open; every street passable; ambulance access restored; last
  crossing reopens; half / 90% / last building under 1 ft at the door; creeks back in their banks; standing water down 95%; each gauge
  back within 1 ft of its pre-storm level, with the **USGS observed time beside it** (gauge records extended to May 20). Milestones the
  run did not reach before the next storm are projected from the last 12 hours' trend and marked ≈. A note gives the water budget
  (peak volume on the ground, how much soaked in and evaporated) and how long the remaining puddles in dips with no outlet should take.
- **Map layer *How long it stood***: how many hours each place had ≥6″ of water (minutes → 48 h+). Hover a cell for when it drained;
  click a building for when it went over and back under 1 ft.

## VR: in the browser and in a headset
Press **VR**. What happens depends on where the page is open:
- **In a VR headset's browser** (for example Meta Quest Browser), or desktop Chrome/Edge with a PC headset connected
  (SteamVR or Quest Link): the page enters immersive VR. The model appears on a virtual table: squeeze a controller to grab,
  move and turn it; push the thumbstick forward/back to scale it, left/right to rotate; use the floating menu (below) to switch layers. Headset VR needs the page on HTTPS (or localhost), so
  host the folder on any HTTPS static host (GitHub Pages, Netlify, an internal web server).
- **Anywhere else** (desktop, laptop, phone, tablet): the **VR view** opens in the page itself. The map fills the window and you
  stand at eye level in the landscape. Drag to look around, or press **Tilt** on a phone or tablet and look around by moving the
  device. Hold the on-screen arrows (or WASD, Space/C) to move; Up and Down change height. **Stereo** splits the screen into left-
  and right-eye views for a phone VR viewer (Cardboard-style) and goes full screen. **Exit** (or Esc) returns to the map.
- **Selecting things in VR.** In the VR view, tap or click a building or a spot to see its card (water depth, peak, coordinates);
  the map layers (Water now, Velocity, Peak depth, Arrival time, How long it stood, Emergency access), the map tools and the
  legend stay on screen, and **Controls** opens the location, storm, Run/Pause and the counts in a side panel. In **Stereo** a
  circle marks the centre of each eye: a tap inspects what the circles are on, and the card shows in both eyes.
- In a **headset**, a menu floats to the left of the table and an info card to the right. Point a controller at the menu and pull
  the trigger to press a button (Run/Pause, Next area, each map layer, Satellite/Streets, Labels, Flow, Reset table, Clear info);
  point at the model and pull the trigger to inspect a building or a spot: its card appears on the info panel and a red marker
  shows where. In the rescue game the trigger still sends the helicopter.

## Big map, phones and coordinates
- The map fills the width of the window; the controls sit below it. **Full map** (in the map tools) fills the whole window;
  Esc returns.
- On a phone the map takes the screen, the map tools fold into the **☰ Map** button, the controls stack below the map, and the
  buttons are sized for fingers. One finger pans, two fingers pinch-zoom and turn. Turn the phone sideways for a full-screen map.
- Click or tap anywhere to see the latitude and longitude in decimal degrees (WGS84), with a **Copy** button; building cards show
  the building's coordinates too.

## CAVE (browser)
Keep one window as the control window. On the machine driving the walls, open the same page once per wall in the same
browser profile, adding the wall name after `#`:

    index.html#cave-front   index.html#cave-left   index.html#cave-right   index.html#cave-floor
    (also #cave-back, #cave-ceiling; add -l or -r for each eye of a passive‑stereo wall, e.g. #cave-front-l)

Make each wall window full screen on its projector. Walls follow the control window's view, location, storm and layers
(synchronised with BroadcastChannel, so all windows must be on the same machine and browser). Press **CAVE** in the
control window to enter the CAVE's size and head position. A game controller on the control machine moves the view.
For multi‑PC CAVEs, head tracking or quad‑buffer stereo, use the Unity edition.

## Navigation (like Google Earth Pro)
- **Mouse**: left-drag grabs the ground and moves it (and glides on when you let go); the wheel zooms toward the point under the
  cursor; right-drag up/down zooms; middle-drag, or Shift/Ctrl + left-drag, tilts and turns the view; double-click zooms in on a
  spot, double right-click zooms out. Touch: one finger pans, two fingers pinch-zoom and turn.
- **Keyboard**: arrows (or WASD in Unity) pan; Shift + arrows turn and tilt; Page Up / Page Down or + / − zoom; N = north up;
  U = look straight down; R = reset (north up, straight down).
- **On-screen controls** (left of the view): a compass that shows north (click it for north up), turn and tilt buttons, a
  top-down button, and a zoom slider with + and −. A status bar at the top of the view shows the latitude/longitude and elevation
  under the cursor, the eye altitude, tilt and heading. The turning point stays on the ground at the centre of the view.
