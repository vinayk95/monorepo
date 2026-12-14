"""MASM preprocessing, pattern mining, topic modeling, and opinion summaries."""

from __future__ import annotations

import csv
import html
import json
import re
from collections import Counter, defaultdict
from pathlib import Path
from typing import Iterable, Sequence

import numpy as np
from nltk import pos_tag, word_tokenize
from sklearn.decomposition import LatentDirichletAllocation
from sklearn.feature_extraction.text import CountVectorizer
from vaderSentiment.vaderSentiment import SentimentIntensityAnalyzer

_URL = re.compile(r"https?://\S+|www\.\S+", re.IGNORECASE)
_MENTION = re.compile(r"@\w+")
_TOKEN = re.compile(r"[A-Za-z][A-Za-z']*")
_VADER = SentimentIntensityAnalyzer()


def preprocess_tweet(text: str) -> str:
    """Apply the thesis' ordered URL/mention/RT/hashtag/repetition cleanup."""
    text = html.unescape(text or "")
    text = _URL.sub("URL ", text)
    text = _MENTION.sub("AT_USER ", text)
    text = re.sub(r"(?i)(?:^|\s)RT\s+", " ", text)
    text = re.sub(r"#(\w+)", r"\1", text)
    # Collapse elongated runs (3+); preserve ordinary doubled letters.
    text = re.sub(r"(.)\1{2,}", r"\1", text)
    text = re.sub(r"[\\|[\];:{}\-+()<>\?!@#%*,=/\"`~$^&]", " ", text)
    text = re.sub(r"\b(?:URL|AT_USER)\b", " ", text, flags=re.IGNORECASE)
    return re.sub(r"\s+", " ", text).strip()


def classify_sentiment(text: str) -> tuple[str, float]:
    """VADER polarity with standard compound cutoffs."""
    compound = _VADER.polarity_scores(text)["compound"]
    label = "positive" if compound >= 0.05 else "negative" if compound <= -0.05 else "neutral"
    return label, float(compound)


def is_subjective(text: str, include_neutral: bool = True) -> bool:
    """Thesis forwards positive and neutral (not negative) posts to extraction."""
    label, _ = classify_sentiment(text)
    return label != "negative" and (include_neutral or label == "positive")


def noun_tokens(text: str) -> list[str]:
    """Extract singular/plural common and proper nouns from tokenized text."""
    tokens = word_tokenize(text)
    return [
        word.lower()
        for word, tag in pos_tag(tokens)
        if tag in {"NN", "NNS", "NNP", "NNPS"} and _TOKEN.fullmatch(word)
    ]


def prune_frequent_nouns(
    noun_sequences: Sequence[Sequence[str]], min_support: float = 0.01
) -> set[str]:
    """Keep nouns occurring in at least min_support fraction of posts."""
    if not 0 <= min_support <= 1:
        raise ValueError("min_support must be between 0 and 1")
    if not noun_sequences:
        return set()
    counts = Counter(noun for seq in noun_sequences for noun in set(seq))
    threshold = max(1, int(np.ceil(min_support * len(noun_sequences))))
    return {noun for noun, count in counts.items() if count >= threshold}


def mine_gap_patterns(
    sequences: Sequence[Sequence[str]],
    min_support: float = 0.01,
    max_gap: int = 2,
    max_length: int = 5,
) -> dict[tuple[str, ...], int]:
    """Mine ordered subsequences; support counts each input sequence once.

    A neighboring pattern pair must be at most ``max_gap`` positions apart
    (thesis example uses gap constraint 2). Pair co-occurrence upper bounds
    prune extensions before support counting, as in CM-SPAM's CMAP strategy.
    """
    if max_gap < 1 or max_length < 1:
        raise ValueError("max_gap and max_length must be positive")
    if not 0 <= min_support <= 1:
        raise ValueError("min_support must be between 0 and 1")
    n = len(sequences)
    if n == 0:
        return {}
    threshold = max(1, int(np.ceil(min_support * n)))
    clean = [list(seq) for seq in sequences]
    singleton_count: Counter[str] = Counter()
    pair_count: Counter[tuple[str, str]] = Counter()
    for seq in clean:
        singleton_count.update(set(seq))
        pairs = {
            (seq[i], seq[j])
            for i in range(len(seq))
            for j in range(i + 1, min(len(seq), i + max_gap + 1))
        }
        pair_count.update(pairs)
    frequent = {item for item, count in singleton_count.items() if count >= threshold}
    patterns: dict[tuple[str, ...], int] = {(item,): singleton_count[item] for item in frequent}

    def occurrences(seq: Sequence[str], pattern: tuple[str, ...]) -> bool:
        positions = [i for i, item in enumerate(seq) if item == pattern[0]]
        for item in pattern[1:]:
            positions = [
                j for i in positions
                for j in range(i + 1, min(len(seq), i + max_gap + 1))
                if seq[j] == item
            ]
            if not positions:
                return False
        return bool(positions)

    level = [(item,) for item in sorted(frequent)]
    while level and len(level[0]) < max_length:
        candidates = set()
        for pattern in level:
            for item in frequent:
                candidate = pattern + (item,)
                if all(pair_count[pair] >= threshold for pair in zip(candidate, candidate[1:])):
                    candidates.add(candidate)
        next_level = []
        for candidate in candidates:
            support = sum(occurrences(seq, candidate) for seq in clean)
            if support >= threshold:
                patterns[candidate] = support
                next_level.append(candidate)
        level = next_level
    return patterns


def significance_prune(
    patterns: dict[tuple[str, ...], int],
    document_count: int,
    min_support: float = 0.01,
) -> dict[tuple[str, ...], int]:
    """Retain patterns meeting the thesis' stated statistical support cutoff."""
    threshold = max(1, int(np.ceil(min_support * document_count)))
    return {pattern: count for pattern, count in patterns.items() if count >= threshold}


def _phrase_documents(
    noun_sequences: Sequence[Sequence[str]], patterns: Iterable[tuple[str, ...]]
) -> list[str]:
    phrases = [p for p in patterns if len(p) > 1]
    documents = []
    for sequence in noun_sequences:
        present = [p for p in phrases if _contains_gap(sequence, p, 2)]
        documents.append(" ".join("_".join(p) for p in present) or "aspect_unknown")
    return documents


def _contains_gap(sequence: Sequence[str], pattern: tuple[str, ...], gap: int) -> bool:
    positions = [i for i, word in enumerate(sequence) if word == pattern[0]]
    for word in pattern[1:]:
        positions = [j for i in positions
                     for j in range(i + 1, min(len(sequence), i + gap + 1))
                     if sequence[j] == word]
    return bool(positions)


def run_pipeline(
    input_csv: str | Path,
    output_json: str | Path = "results/masm_results.json",
    text_column: str = "text",
    min_support: float = 0.01,
    max_gap: int = 2,
    topics: int = 3,
    entity: str | None = None,
) -> dict:
    """Run end-to-end on a CSV with a text column; no data is synthesized."""
    input_csv = Path(input_csv)
    if not input_csv.is_file():
        raise FileNotFoundError(f"Input corpus not found: {input_csv}")
    with input_csv.open(newline="", encoding="utf-8-sig") as handle:
        rows = list(csv.DictReader(handle))
    if not rows or text_column not in rows[0]:
        raise ValueError(f"CSV must contain non-empty rows and a {text_column!r} column")

    cleaned = [preprocess_tweet(row[text_column]) for row in rows]
    labels_and_scores = [classify_sentiment(text) for text in cleaned]
    selected = [i for i, text in enumerate(cleaned) if is_subjective(text)]
    noun_seqs = [noun_tokens(cleaned[i]) for i in selected]
    frequent_nouns = prune_frequent_nouns(noun_seqs, min_support)
    noun_seqs = [[noun for noun in seq if noun in frequent_nouns] for seq in noun_seqs]
    mined = mine_gap_patterns(noun_seqs, min_support, max_gap)
    mined = significance_prune(mined, len(noun_seqs), min_support)
    multiword = {p: n for p, n in mined.items() if len(p) > 1}

    aspect_labels: dict[str, int] = {}
    topic_terms: list[list[str]] = []
    if multiword and topics > 0:
        docs = _phrase_documents(noun_seqs, multiword)
        vectorizer = CountVectorizer(token_pattern=r"(?u)\b\w+\b")
        matrix = vectorizer.fit_transform(docs)
        model = LatentDirichletAllocation(n_components=min(topics, max(1, len(multiword))),
                                           random_state=0, learning_method="batch")
        assignments = model.fit_transform(matrix)
        vocabulary = np.array(vectorizer.get_feature_names_out())
        term_topics = model.components_.argmax(axis=0)
        for pattern in multiword:
            token = "_".join(pattern)
            positions = np.flatnonzero(vocabulary == token)
            if len(positions):
                aspect_labels[" ".join(pattern)] = int(term_topics[positions[0]])
        for component in model.components_:
            top = component.argsort()[::-1][:8]
            topic_terms.append([term.replace("_", " ") for term in vocabulary[top]])

    summaries = defaultdict(Counter)
    for index in selected:
        label, _ = labels_and_scores[index]
        seq = noun_tokens(cleaned[index])
        for pattern in multiword:
            if _contains_gap(seq, pattern, max_gap):
                summaries[" ".join(pattern)][label] += 1

    result = {
        "documents": len(rows),
        "selected_subjective_posts": len(selected),
        "frequent_nouns": sorted(frequent_nouns),
        "patterns": [{"terms": list(pattern), "support_count": count,
                      "support": count / len(noun_seqs) if noun_seqs else 0.0}
                     for pattern, count in sorted(mined.items())],
        "aspect_topics": aspect_labels,
        "topic_terms": topic_terms,
        "sentiment_summaries": {aspect: dict(counts) for aspect, counts in summaries.items()},
        "entity_filter": entity,
        "notes": [
            "Entity-aware Sqn2Vec embeddings and clustering require pretrained vectors; not inferred.",
            "Topic labels are unsupervised and topic numbering is arbitrary.",
        ],
    }
    output_path = Path(output_json)
    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(json.dumps(result, indent=2), encoding="utf-8")
    return result
