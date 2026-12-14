"""Reusable analysis workflows for the project notebooks."""
from pathlib import Path
import re

import pandas as pd
from sklearn.cluster import KMeans
from sklearn.feature_extraction.text import TfidfVectorizer
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import accuracy_score, classification_report
from sklearn.model_selection import train_test_split
from sklearn.naive_bayes import MultinomialNB
from sklearn.pipeline import make_pipeline
from sklearn.svm import LinearSVC

ROOT = Path(__file__).resolve().parents[1]
DATA = ROOT / "data"


def pagerank_search_demo():
    import numpy as np
    from .PageRank import compute_pagerank
    from .SearchEngine import SearchService

    docs = ["Information retrieval uses TF-IDF and PageRank.", "Python supports machine learning and NLP.", "Word2Vec and Doc2Vec encode semantic meaning."]
    print(SearchService(docs).search_query("information retrieval"))
    transition = np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]], dtype=float)
    print(compute_pagerank(transition))


def run_citation_pagerank(input_path=None, make_plots=True):
    """Reproduce the original PR notebook's ACM citation-network analysis."""
    import collections
    import networkx as nx
    import numpy as np

    path = Path(input_path) if input_path else DATA / "outputacm.txt"
    if not path.is_file():
        raise FileNotFoundError(
            f"Missing citation corpus: {path}. Place the original outputacm.txt in data/."
        )
    graph = nx.DiGraph()
    papers = {}
    venue = None
    paper_id = None
    with path.open(encoding="utf-8") as source:
        for line in source:
            line = line.rstrip("\n")
            if not line:
                venue, paper_id = None, None
            elif line.startswith("#c"):
                venue = line[2:]
            elif line.startswith("#i"):
                paper_id = int(line[6:])
                graph.add_node(paper_id)
                papers[paper_id] = {"venue": venue}
            elif line.startswith("#*") and paper_id is not None:
                papers[paper_id]["title"] = line[2:]
            elif line.startswith("#t") and paper_id is not None:
                papers[paper_id]["year"] = int(line[2:])
            elif line.startswith("#%") and paper_id is not None:
                graph.add_edge(paper_id, int(line[2:]))

    ranks = nx.pagerank(graph)
    rows = []
    for node, score in ranks.items():
        metadata = papers.get(node, {})
        rows.append({
            "paper_id": node, "title": metadata.get("title"),
            "year": metadata.get("year"), "venue": metadata.get("venue"),
            "citation": graph.in_degree(node), "pagerank": score,
        })
    frame = pd.DataFrame(rows)
    print(f"#Nodes: {graph.number_of_nodes()}, #Edges: {graph.number_of_edges()}")
    print("Mean in-degree:", np.mean([degree for _, degree in graph.in_degree()]))
    print("Citation/PageRank correlation:", frame[["citation", "pagerank"]].corr().iloc[0, 1])
    print("Lowest PageRank, highly cited:\n", frame[frame.pagerank <= 3e-6].nlargest(10, "citation"))
    print("Highest PageRank, low citation:\n", frame[frame.pagerank > 3e-5].nsmallest(10, "citation"))
    if make_plots:
        import matplotlib.pyplot as plt
        degree_counts = collections.Counter(dict(graph.in_degree()).values())
        degree, count = zip(*sorted(degree_counts.items()))
        plt.scatter(np.array(degree) + 1, count)
        plt.xscale("log")
        plt.yscale("log")
        plt.title("Citation degree distribution")
        plt.show()
        plt.hist(list(ranks.values()), bins=100)
        plt.title("PageRank distribution")
        plt.show()
        plt.scatter(frame.citation + 1, frame.pagerank, marker=".")
        plt.xscale("log")
        plt.yscale("log")
        plt.xlabel("Citations (+1)")
        plt.ylabel("PageRank")
        plt.show()
    return graph, frame


def load_conference_data(files=None):
    files = files or ["icse.txt"]
    frames = []
    names = ["id", "title", "title_small", "year", "date", "unnamed", "conference", "conference_short", "reference1", "reference2", "reference3"]
    for filename in files:
        frame = pd.read_csv(DATA / filename, sep="\t", header=None)
        if frame.shape[1] == len(names):
            frame.columns = names
        frames.append(frame)
    return pd.concat(frames, ignore_index=True)


def run_classification():
    data = load_conference_data()
    data = data.dropna(subset=["title", "conference_short"])
    X, y = data.title.astype(str), data.conference_short.astype(str)
    if y.nunique() < 2:
        print("Skipping supervised classifiers: at least two conference labels are required.")
    else:
        stratify = y if y.value_counts().min() >= 2 else None
        x_train, x_test, y_train, y_test = train_test_split(X, y, test_size=.25, random_state=42, stratify=stratify)
        for name, classifier in [("Naive Bayes", MultinomialNB()), ("SVM", LinearSVC()), ("Logistic regression", LogisticRegression(max_iter=1000))]:
            model = make_pipeline(TfidfVectorizer(stop_words="english", ngram_range=(1, 2)), classifier)
            model.fit(x_train, y_train)
            print(name, "accuracy:", accuracy_score(y_test, model.predict(x_test)))
            print(classification_report(y_test, model.predict(x_test), zero_division=0))
    matrix = TfidfVectorizer(stop_words="english", max_features=1000).fit_transform(X)
    labels = KMeans(n_clusters=min(3, len(X)), n_init=10, random_state=42).fit_predict(matrix)
    print("TF-IDF K-means cluster sizes:", pd.Series(labels).value_counts().sort_index().to_dict())


def _sentences():
    from nltk.tokenize import sent_tokenize
    sentences = []
    for path in sorted(DATA.glob("*.txt")):
        text = path.read_text(encoding="utf-8", errors="replace")
        try:
            parts = sent_tokenize(text)
        except LookupError:
            parts = re.split(r"(?<=[.!?])\s+", text)
        sentences.extend(part.split() for part in parts if part.strip())
    return sentences


def run_word2vec():
    from gensim.models import Word2Vec
    sentences = _sentences()
    model = Word2Vec(sentences, vector_size=100, window=5, min_count=2, workers=1, seed=42)
    output = ROOT / "artifacts" / "word2vec.model"
    output.parent.mkdir(parents=True, exist_ok=True)
    model.save(str(output))
    if model.wv.index_to_key:
        print(model.wv.most_similar(model.wv.index_to_key[0]))
    return model


def run_doc2vec():
    from gensim.models.doc2vec import Doc2Vec, TaggedDocument
    sentences = _sentences()
    docs = [TaggedDocument(words=words, tags=[str(i)]) for i, words in enumerate(sentences) if words]
    model = Doc2Vec(docs, vector_size=100, window=5, min_count=2, epochs=40, workers=1, seed=42)
    output = ROOT / "artifacts" / "doc2vec.model"
    output.parent.mkdir(parents=True, exist_ok=True)
    model.save(str(output))
    if docs:
        print(model.dv.most_similar(docs[0].tags[0]))
    return model


def export_title_tfidf(titles, output_path):
    """Export a term-by-document TF-IDF table and its vocabulary as CSV."""
    vectorizer = TfidfVectorizer(stop_words="english")
    matrix = vectorizer.fit_transform(titles)
    table = pd.DataFrame(matrix.toarray().T, index=vectorizer.get_feature_names_out())
    table.to_csv(output_path, sep="\t", index_label="term")
    return table
