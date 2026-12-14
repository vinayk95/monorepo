"""Reusable indexing, search, spelling correction, and highlighting utilities."""
from collections import Counter
from datetime import datetime
import json
from pathlib import Path
import re

from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.metrics.pairwise import cosine_similarity


class SearchEngineIndex:
    def __init__(self, max_features=10000):
        self.vectorizer = TfidfVectorizer(max_features=max_features, stop_words="english")
        self.tfidf_matrix = None
        self.documents = []

    def fit_transform(self, documents: list[str]):
        self.documents = documents
        self.tfidf_matrix = self.vectorizer.fit_transform(documents)
        return self.tfidf_matrix

    def search(self, query: str, top_k=5):
        if self.tfidf_matrix is None:
            raise ValueError("Index has not been fitted with documents.")
        query_vec = self.vectorizer.transform([query])
        scores = cosine_similarity(query_vec, self.tfidf_matrix).flatten()
        top_indices = scores.argsort()[::-1][:top_k]
        return [
            {"doc_id": idx, "score": scores[idx], "text": self.documents[idx]}
            for idx in top_indices if scores[idx] > 0
        ]


def index_text_files(source, destination, update=False):
    """Read UTF-8 text files recursively and persist a portable JSON document index."""
    source, destination = Path(source), Path(destination)
    if not source.exists() or not source.is_dir():
        raise ValueError(f"Document directory does not exist: {source}")
    documents = []
    for path in sorted(source.rglob("*")):
        if path.is_file():
            try:
                documents.append({
                    "path": str(path),
                    "modified": datetime.fromtimestamp(path.stat().st_mtime).isoformat(),
                    "text": path.read_text(encoding="utf-8"),
                })
            except (UnicodeDecodeError, OSError):
                continue
    if update and destination.exists():
        existing = json.loads(destination.read_text(encoding="utf-8"))
        by_path = {item["path"]: item for item in existing}
        by_path.update({item["path"]: item for item in documents})
        documents = list(by_path.values())
    destination.parent.mkdir(parents=True, exist_ok=True)
    destination.write_text(json.dumps(documents, ensure_ascii=False, indent=2), encoding="utf-8")
    return documents


def highlight_terms(text: str, query_terms: list[str], tag: str = "mark") -> str:
    """Highlight query terms in text using HTML tags."""
    if not text or not query_terms:
        return text
    terms = sorted((re.escape(term) for term in query_terms if term.strip()), key=len, reverse=True)
    if not terms:
        return text
    pattern = re.compile(r"\b(" + "|".join(terms) + r")\b", re.IGNORECASE)
    return pattern.sub(f"<{tag}>\\1</{tag}>", text)


class SimpleSpellChecker:
    def __init__(self, corpus_texts: list[str] = None):
        self.word_counts = Counter()
        if corpus_texts:
            self.train(corpus_texts)

    def train(self, texts: list[str]):
        for text in texts:
            self.word_counts.update(re.findall(r"\w+", text.lower()))

    def edits1(self, word):
        letters = "abcdefghijklmnopqrstuvwxyz"
        splits = [(word[:i], word[i:]) for i in range(len(word) + 1)]
        deletes = [left + right[1:] for left, right in splits if right]
        transposes = [left + right[1] + right[0] + right[2:] for left, right in splits if len(right) > 1]
        replaces = [left + char + right[1:] for left, right in splits if right for char in letters]
        inserts = [left + char + right for left, right in splits for char in letters]
        return set(deletes + transposes + replaces + inserts)

    def known(self, words):
        return {word for word in words if word in self.word_counts}

    def candidates(self, word):
        return self.known([word]) or self.known(self.edits1(word)) or [word]

    def correct(self, word: str) -> str:
        word = word.lower()
        return max(self.candidates(word), key=self.word_counts.get) if self.word_counts else word


class SearchService:
    def __init__(self, documents: list[str]):
        self.index = SearchEngineIndex()
        self.index.fit_transform(documents)
        self.spell_checker = SimpleSpellChecker(documents)

    def search_query(self, query: str, top_k=5):
        corrected_terms = [self.spell_checker.correct(word) for word in query.split()]
        corrected_query = " ".join(corrected_terms)
        results = self.index.search(corrected_query, top_k=top_k)
        for result in results:
            result["highlighted_text"] = highlight_terms(result["text"], corrected_terms)
        return {
            "original_query": query,
            "corrected_query": corrected_query,
            "results": results,
        }
