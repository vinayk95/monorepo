# Microblog Aspect Sequence Miner (MASM)

Runnable Python reconstruction of Vinay Kiran Manjunath's 2021 University of
Windsor thesis, *Mining Twitter Sequences of Product Opinions with Multi-Word
Aspect Terms*. Core operations are reusable in `scripts/Pipeline.py`; the
notebook is a thin launcher. It accepts a user-provided CSV and never fabricates
corpus rows.

## Run

```sh
python3 -m venv .venv
source .venv/bin/activate
pip install -e '.[notebook]'
python -m nltk.downloader punkt punkt_tab averaged_perceptron_tagger_eng
pytest
```

Provide a CSV containing a `text` column, then run:

```sh
python -c 'from scripts.Pipeline import run_pipeline; run_pipeline("data/tweets.csv")'
jupyter lab notebooks/MasmAnalysis.ipynb
```

The result JSON defaults to `results/masm_results.json`. `min_support`, `max_gap`,
`topics`, and text-column name are function arguments. NLTK tokenizer/tagger
resources are required for POS extraction. The pure preprocessing/mining tests
do not require them.

## Reconstructed method

Thesis chapter 3 describes preprocessing (p. 55), VADER subjectivity (pp. 58–61),
frequent noun extraction (p. 62), gap-constrained CM-SPAM (pp. 62–64), Sqn2Vec
(pp. 64–66), phrase LDA (pp. 66–67), and aspect sentiment summaries (pp. 70–71).
This implementation follows the stated cleanup order; retains hashtags after
removing `#`; collapses repeated characters; labels with standard VADER compound
cutoffs; selects positive and neutral posts as the thesis states; extracts NN,
NNS, NNP, NNPS; counts per-post noun support; mines ordered subsequences where
adjacent occurrences are at most two token positions apart by default; and
performs phrase-document LDA and per-aspect sentiment counts.

## Assumptions and deviations

- The thesis identifies CM-SPAM and a gap of 2, but gives no complete executable
  CM-SPAM pseudocode or exact support threshold in the proposal. Mining here is
  a deterministic gap-constrained subsequence enumerator with CMAP-style
  adjacent-pair upper-bound pruning; support counts each post at most once.
- The thesis proposes Sqn2Vec-SIM embeddings and significance pruning, but does
  not give an implementable significance test or trained vectors/corpus. The
  code uses the described minimum-support criterion for pruning; embedding-based
  similarity, entity clustering, and exact Sqn2Vec optimization are not
  fabricated. `entity` is preserved in output as metadata only.
- LDA groups documents represented by mined phrases; topic IDs have no inherent
  order. Sentiment uses VADER compound classes, not a learned aspect-level
  classifier. Polarity counts are limited to the posts admitted by MASM's stated
  positive/neutral extraction gate.
- Preprocessing follows the thesis' listed special-character removal, which
  drops punctuation (including `!`) despite VADER also describing punctuation as
  an intensity signal. The thesis' examples also inconsistently retain/remove
  hashtags and mentions; implementation follows the algorithm steps.

## Results and provenance

The thesis reports Sanders Twitter Corpus aspect extraction:

| System | Precision | Recall | F1 |
|---|---:|---:|---:|
| TAC | 78.5% | 46.8% | 58.6% |
| MAM | 81.2% | 61.0% | 69.66% |
| HCTS | 77.9% | 76.6% | 76.0% |
| MASM (published) | 82.5% | 79.8% | 81.12% |

These are reported thesis results (chapter 4, p. 78), not results of this
reconstruction. The Sanders data and original trained Sqn2Vec vectors were not
provided, so no comparable precision/recall, clustering, or runtime is claimed.
Local unit examples verify preprocessing, support pruning, sequence order,
gap boundaries, and pattern support.

Reference: Manjunath, V. K. (2021). *Mining Twitter Sequences of Product
Opinions with Multi-Word Aspect Terms*. Master's thesis, University of Windsor.
Source PDF was read from `/Users/vinay/Downloads/Manjunath_uwindsor_0115O_12733.pdf`;
it is intentionally not copied into this project.

Related publication: Manjunath, V. K., Ezeife, C. I., et al. (2022).
“Mining Twitter Sequences of Product Opinions with Multi-Word Aspect Terms.”
https://doi.org/10.1007/978-3-031-21047-1_12
