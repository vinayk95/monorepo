# Search Engine & Information Retrieval

Reusable Python implementations for text indexing/search, PageRank, spelling correction, highlighting, and TF-IDF/embedding analyses. Original Java sources are retained in `legacy_java/`; Python workflows live in `scripts/` and notebooks are thin launchers.

## Layout
- `scripts/`: reusable implementations and analysis workflows
- `notebooks/SearchEngineAnalysis.ipynb`: PageRank/citation and search demos, TF-IDF classification/clustering, Doc2Vec, and Word2Vec
- `data/`: input text/tabular corpus files
- `docs/`: original project report and presentation
- `configs/config.yml`: default algorithm settings
- `legacy_java/`: archived Java sources (filenames preserve Java public class names)

## Setup and run
Install [uv](https://docs.astral.sh/uv/) then run `uv sync`; launch notebooks with `uv run jupyter lab notebooks/`. From the project root, import `scripts.Analysis` functions or run `uv run python -c 'from scripts.Analysis import pagerank_search_demo; pagerank_search_demo()'`.

Embedding workflows read text files under `data/` and save trained models under `artifacts/`. The supplied `icse.txt` is used by the classification workflow. Other original corpus files were not present in the source tree, so add them to `data/` to reproduce those corpus-specific experiments. NLTK sentence tokenizer data may need to be installed separately (`uv run python -m nltk.downloader punkt punkt_tab`).
