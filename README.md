# From small systems to simpler decisions

I started with an undergraduate Arduino maze robot, pruning its path as it learned the route. That led from embedded experiments and IoT sketches to monitoring biogas production. Along the way, I spent a day making a small Lua game—a brief detour, but a useful reminder that small projects can be complete projects.

At the University of Windsor, my MSc coursework moved from building a BiblioFinder search engine to selecting features for brain-tumor classification and exploring visual processing. In 2021, I researched mining multi-word product aspects from sequences of tweets. The MASM project here is a later Python reconstruction of that thesis method, not the original 2021 implementation.

 This monorepo brings together projects from that longer path. I’m interested in reducing complexity in concrete ways: pruning a robot’s route, narrowing a feature set, or making a research workflow easier to inspect and run.

## Projects

```text
workspace/
├── hardware/
│   ├── arduino-projects/  # Arduino and IoT sketches, including the maze robot
│   └── biogas-monitoring/ # Biogas monitoring and reporting
├── games/
│   └── pop-the-bubble/    # Lua game
├── ai-ml/
│   ├── search-engine/     # BiblioFinder and information retrieval
│   ├── brain-tumor/       # Classification and feature selection
│   ├── visual-processing/ # Camera calibration and epipolar geometry
│   └── masm/              # Python reconstruction of 2021 thesis research
└── web/
    └── ontario-charge/    # Southern Ontario EV trip planner
```

- [Arduino projects](hardware/arduino-projects/)
- [Biogas monitoring](hardware/biogas-monitoring/)
- [Pop the Bubble](games/pop-the-bubble/)
- [BiblioFinder / search engine](ai-ml/search-engine/)
- [Brain-tumor classification](ai-ml/brain-tumor/)
- [Visual processing](ai-ml/visual-processing/)
- [MASM reconstruction](ai-ml/masm/)
- [Ontario Charge EV planner](web/ontario-charge/)
