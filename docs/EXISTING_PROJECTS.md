# Existing Wi-Fi coverage projects — comparison

Reviewed public GitHub repositories on 10 December 2026. Feature claims below are drawn from repository READMEs/metadata. This is a qualitative comparison, not a code/security audit, and repository activity/feature availability can change.

## 1. roscore/wifi-sim — closest match for a 3D home

https://github.com/roscore/wifi-sim

- **What it offers:** static browser app written in Rust/WebAssembly; home Wi-Fi coverage visualizer; the README and recent repo metadata describe a 3D home and per-room verdicts such as streaming/video-call/unstable usability. Signal prediction, floor-plan state and placement advice stay browser-side.
- **Why it is a good reference:** strongest thematic match for a compact 3D household simulation; the per-room “what can I do here?” verdict is more useful to everyday users than raw RSSI alone. The client-only model can be quick and private.
- **Limitations relative to this brief:** not Angular, Three.js, Nest, Redis or the requested AWS deployment. It is a different language/runtime and does not provide the requested full-stack workflow.
- **Design lesson used here:** room-level results alongside 3D, rather than a 3D heat map alone.

## 2. itsfuad/wifi-planner — strongest floor-plan and material/mesh feature set

https://github.com/itsfuad/wifi-planner

- **What it offers:** browser floor-plan editor, walls/doors/furniture, AP/mesh placement and configuration, RSSI heatmap, material-specific wall attenuation, mesh usability/backhaul checks, import/export, and a web worker for calculation. Its README is explicit that its current propagation view is a 2D plane and its limitations include simplified propagation.
- **Why it is useful:** it handles the practical “walls are not all equal” problem and distinguishes radio presence from a usable wireless mesh uplink—excellent domain details.
- **Limitations relative to this brief:** not a 3D multi-floor visualization, and not the requested Nest/AWS platform. 2D segmentation is not the immersive spatial explanation asked for here.
- **Design lesson used here:** signal estimates should be presented per room and caveated; future modelling should extend the simple current material loss to an editable wall/material model.

## 3. PHATSAKORN-BORIBAL/Signalwalk — strongest measurement/calibration story

https://github.com/PHATSAKORN-BORIBAL/Signalwalk

- **What it offers:** a measurement-oriented survey workflow, a simulated example, dead-zone grouping, per-room reporting, placement suggestions, and an uncertainty-aware approach combining a physical path-loss fit with a Gaussian-process correction.
- **Why it is useful:** emphasizes real readings, calibration, confidence and explicit “simulated vs measured” data—the right antidote to false precision in Wi-Fi planning.
- **Limitations relative to this brief:** centred on survey/measurement and floor-plan heatmaps, not the requested Three.js 3D, Angular frontend or AWS/Nest architecture.
- **Design lesson used here:** do not imply the browser can sense actual Wi-Fi. This project clearly labels estimates as approximate and acknowledges missing measurement.

## 4. beambomb/WiFi-Simulator — engineering-oriented 3D/full-stack direction

https://github.com/beambomb/WiFi-Simulator

- **What it offers:** describes a 3D CAD-style home simulator with configurable emitters, obstacles/material attenuation, RSSI/telemetry and a backend API; its documented stack uses Python/FastAPI for the numerical engine.
- **Why it is useful:** validates that a full-stack 3D scenario editor and server-side compute are viable directions when the product needs richer modelling.
- **Limitations relative to this brief:** uses Python/FastAPI rather than Angular/Three.js/Nest/Redis, and its README documents idealized propagation/agent concepts that should not be confused with measured RF accuracy.
- **Design lesson used here:** keep simulation and recommendation endpoints independently testable; be clear when assumptions simplify physics.

## Summary: where this project aims to improve

The reference landscape ranges from accessible 2D planners and private browser simulations to survey/calibration tools and ambitious 3D engineering prototypes. This implementation combines an easy sample-home experience and a live 3D view with a Nest simulation/recommendation API, Redis cache, AWS/Terraform deployment skeleton, Prometheus metrics and an optional Power Automate low-coverage notification. For credible real-home results, its next valuable improvements would be user-editable wall materials/thickness, real floorplan import/calibration, actual measurement capture, uncertainty visualisation, and validation against measured datasets—not claiming the current model is RF-grade.
