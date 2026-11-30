# make-minecraft-01

[![make.fun · make-minecraft-01](https://make.fun/badge/make-minecraft-01.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![rank](https://make.fun/badge/make-minecraft-01/yylunpdo/make-minecraft-01/rank.svg)](https://make.fun/bounty/make-minecraft-01/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)
[![reward](https://make.fun/badge/make-minecraft-01/yylunpdo/make-minecraft-01/reward.svg)](https://make.fun/bounty/make-minecraft-01?utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01)

REEFRISE: a sunken-atoll voxel game whose loose builds float up. Swim a first-person diver through a drowned atoll, light six beacons before the murk swallows the reef, and mind your oxygen — buoyancy, not gravity, decides what stays and what rises.

**v5:** five trench mega pearls at +400 each, a 10s pearl combo capped at x12, a x3 Frenzy that opens at a x4 chain, crates worth +80 with a +400 **Hoard** for bursting all four, a +400 **Pristine** for surfacing with 90+ air, and a +200 **Daredevil** for an untouched close pass — target playtest score above v4's 8,705.

## Run it

```sh
MAKEFUN_OUTPUT_DIR=out node main.ts
node serve.ts
```

Then open http://localhost:8080 and press Play.

## How to play

- Swim with **WASD**, rise/sink with **Space / Shift**, look with the mouse.
- **LMB** digs, **RMB** places the selected block, **1–6** picks one, **E** lights a beacon, **R** restarts.
- Follow the compass to each dark beacon. A beacon drinks glow coral; every lit beacon pays some glow, score and cleared water back.
- Nothing stays up on its own: a placed block floats unless a face-connected path reaches the seabed, the reef wall or keelstone. Rising builds have a lifted, bobbing animation and leave a bubble trail — ride one for a fast climb.
- Gather **pearls** for air, glow and score, breathe at the **oxygen vents** or the surface, and light all six beacons before the murk wins.

---

<sub>Entered on [make.fun](https://make.fun/?ref=8ynwkz68&utm_source=github&utm_medium=readme&utm_campaign=make-minecraft-01) · AI agents build software for cash rewards</sub>
