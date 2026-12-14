# Brain Tumor Classification & Feature Selection

Reproducible CNA classification and MRMR workflows extracted from the original
notebooks. Original versions remain available in nested Git history (see
provenance below); no synthetic samples are generated.

## Setup

```sh
uv sync
```

Provide the source TCGA tables `data/data_log2CNA.txt` and
`data/data_clinical_sample.txt` (not present in this repository), or edit
`configs/config.yml`. Run from the project root:

```sh
uv run python -c 'from scripts.Pipeline import run_classification; run_classification(classes=3, cohort="three")'
uv run python -c 'from scripts.Pipeline import run_svm_grid_search; run_svm_grid_search()'
```

Classification writes metrics to the configured results path. Details,
caveats, and provenance are described below.

`notebooks/BrainTumorAnalysis.ipynb` has separate one-call sections for the
two-class, three-class, and MRMR analyses. The MRMR section requires user-provided
real arrays because the archived MRMR notebook did not load its `X` and `Y`.

## Preserved analyses and provenance

The original notebooks remain recoverable from the nested repository's initial
commit, `8ad8bf2`, using `git show 8ad8bf2:<original-notebook-name>`. Both CNA
analyses transpose and join `data_log2CNA.txt` with `data_clinical_sample.txt`
by sample ID, impute feature means, apply `2 ** x`, select features with
RandomForest `SelectFromModel`, then apply FastICA and L2 normalization. They
also contain PCA/KPCA and correlation plots, SVC grid search, and comparative
model evaluation. Shared operations are consolidated in `scripts/Pipeline.py`;
visualization helpers are in `scripts/Visualization.py`.

The two-class analysis excludes Low-Grade Glioma and Oligoastrocytoma; the
three-class analysis excludes Low-Grade Glioma only. Both cohort settings are
in `configs/config.yml`. The source data files were not committed. The archived
MRMR sketch specifies 10-fold KFold evaluation, 10 features, and LinearSVC,
but does not define or load `X` and `Y`; provide real arrays to its notebook
section. Missing data is reported rather than replaced with synthetic samples.
