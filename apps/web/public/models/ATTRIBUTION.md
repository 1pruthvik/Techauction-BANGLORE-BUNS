# 3D model attribution

The `.glb` furniture in this folder is **CC0 1.0 Universal (public domain)**. Nothing
here is required by the licence, but the provenance is recorded so the source can be
audited and re-downloaded.

| File | Source | Author | Licence |
| --- | --- | --- | --- |
| `sofa.glb`, `sofa-corner.glb`, `coffee-table.glb`, `rug.glb`, `tv.glb`, `plant.glb`, `floor-lamp.glb`, `dining-table.glb`, `chair.glb`, `bed.glb`, `side-table.glb`, `bookcase.glb`, `desk.glb`, `office-chair.glb`, `monitor.glb`, `kitchen-cabinet.glb`, `fridge.glb`, `stove.glb`, `toilet.glb`, `bathtub.glb`, `sink.glb`, `speaker.glb` | [Kenney Furniture Kit](https://kenney.nl/assets/furniture-kit), mirrored as `.glb` in [Touhid-HZ/shooter-asset-library](https://github.com/Touhid-HZ/shooter-asset-library) (`assets/props/k-furniture-*.glb`) | Kenney Vleugels (kenney.nl) | CC0 1.0 |

Notes on integration:

- Models are authored Y-up with the base at `y = 0`; the studio normalises each one to a
  real-world footprint at load time (see `core/models.service.ts`).
- Each file is a single glTF 2.0 binary with embedded materials — no external textures,
  so the whole library is under 400 kB.
- Models are used as **scene decoration only**. They never contribute to the RF solve:
  walls, materials and openings stay the single source of truth for coverage.
