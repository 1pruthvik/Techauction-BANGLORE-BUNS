# Propagation model

Every number in SignalForge comes from one function:

```
P_rx(dBm) = EIRP − [ PL(d₀) + 10·n·log₁₀(max(d, 1)/d₀) + Σ L_wall + Σ L_slab ]
```

| Symbol | Meaning | Source |
| --- | --- | --- |
| `EIRP` | AP transmit power + antenna gain, per radio | Plan settings, default 20 / 23 / 18 dBm |
| `PL(d₀)` | Free-space loss at 1 m and the band midpoint | Friis |
| `n` | Path-loss exponent | 2.0 default, calibrated 1.6–3.4 |
| `d` | 3D distance from mount height to 1.1 m receiver, floor of 1 m | Geometry |
| `L_wall` | Attenuation of each wall crossed, per frequency | Material table |
| `L_slab` | Attenuation through each floor slab, by incidence angle | Slab table |

Rooms are rasterised at **0.25 m** and clipped to the interior polygon. A cell is *covered* when its
strongest serving AP is at or above the target (default **−67 dBm**). Coverage percentages exclude
the wall band and anything outside the interior.

## Band constants

| | 2.4 GHz | 5 GHz | 6 GHz |
| --- | --- | --- | --- |
| Midpoint | 2.437 GHz | 5.523 GHz | 6.525 GHz |
| Free-space loss @1 m | 40.2 dB | 47.3 dB | 48.7 dB |
| Default EIRP | 20 dBm | 23 dBm | 18 dBm |
| Noise floor (20 MHz, 10 dB NF) | −91.0 dBm | −91.0 dBm | −91.0 dBm |
| Noise floor (80 MHz, 10 dB NF) | −85.0 dBm | −85.0 dBm | −85.0 dBm |

## Wall attenuation (dB)

| Material | 2.4 GHz | 5 GHz | 6 GHz | Notes |
| --- | --- | --- | --- | --- |
| Drywall / stud | 2.9 | 2.4 | 1.4 | Interior partition |
| Brick | 6.6 | 9.0 | 9.9 | Solid masonry |
| Concrete | 14.7 | 26.5 | 29.9 | Non-reinforced |
| Reinforced concrete | 17.0 | 26.0 | 30.0 | Rebar mesh |
| Glass | 0.5 | 6.1 | 8.3 | Low-iron window |
| Low-E glass | 23.5 | 29.9 | 29.8 | Metal coating kills 5/6 GHz |
| Wood | 0.7 | 1.8 | 2.1 | Door or timber wall |
| Metal | 40 | 40 | 40 | Effectively a wall |

Doors and windows are **openings**, not extra loss: the wall segment they sit in is skipped, and
their own loss is added. An open arch is free.

## Slab attenuation (dB, negative = loss through the floor)

| Slab | 0° | 60° | 75° |
| --- | --- | --- | --- |
| Timber (2.4 / 5 / 6) | −2.5 / −2.7 / −3.1 | 3.4 / 4.2 / 4.0 | 5.4 / 6.6 / 6.4 |
| Concrete (2.4 / 5 / 6) | −11.5 / −20.2 / −22.8 | 12.4 / 22.0 / 24.7 | 13.6 / 23.4 / 26.2 |

A device directly above an AP crosses the slab almost perpendicularly (0°), which is the *cheapest*
path. Steep angles pay more. Stairwells punch a shaft through every floor and are solved as
interior space.

## Quality bands

| Tier | dBm | Colour |
| --- | --- | --- |
| Excellent | ≥ −55 | mint |
| Good | −65 … −55 | teal |
| Fair | −72 … −65 | blue |
| Weak | −80 … −72 | amber |
| Unusable | < −80 | red |

## Views

* **Signal** — strongest serving AP per cell.
* **Auto band** — the band a steering client would choose given −70/−72 dBm thresholds.
* **Speed** — MAC efficiency × MCS ceiling, capped by the plan's internet plan.
* **Roaming** — AP ownership map; boundaries show where a client would hop.
* **Overlap** — number of APs above target in a cell; 2 is healthy, 4+ means wasted airtime.
* **Interference** — SINR from the serving AP against every other AP plus noise.
* **Change** — signed difference against the captured baseline.

## Calibration

`POST /api/coverage/calibrate` (and the Survey tab) runs a small least-squares fit over the survey
readings:

1. Per band, fit a global scalar `offset` so the median error is zero.
2. Fit `n` (fade rate) with walls held at their table values.
3. Fit a wall multiplier `k` with `n` held at its fitted value.
4. Clamp `n ∈ [1.6, 3.4]`, `k ∈ [0.5, 2.0]`, `offset ∈ [−12, 12]` and report RMSE before/after.

Fewer than two readings in a band falls back to the published defaults and emits a warning instead
of a misleading fit.

## Known limits

* No reflections, diffraction or MIMO beamforming. Corners and corridors read darker than reality.
* Interference is co-channel power only; neighbouring networks are modelled as a flat noise rise.
* Wall thickness is a visual property; loss is per crossing.
* 6 GHz assumes a clean band with no incumbent interference.
