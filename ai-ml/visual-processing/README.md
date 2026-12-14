# Visual Processing & Computer Vision

Camera calibration and epipolar geometry analyses are implemented in
`scripts/VisualProcessing.py`; `notebooks/VisualProcessing.ipynb` has independent
one-line entry points for each interactive analysis.

Install with `uv sync`. Run the notebook from `notebooks/`, or run
`python scripts/VisualProcessing.py epipolar-headless` to decode the supplied
`assets/LeftView.gif` and `assets/RightView.gif` and test feature-based matching
without a GUI. `configs/config.yml` records the project asset and data paths.

**Calibration data is missing:** `data/2D.txt` and `data/3D.txt` were not
provided, so calibration cannot run yet. Add matching correspondence files:
the 2D file has a header followed by `u v` rows; the 3D file starts with its
point count followed by `x y z` rows. Both inputs must have at least six
corresponding points.
