"""Loading and preparation of the TCGA-style CNA and clinical tables."""
from __future__ import annotations

from pathlib import Path

import pandas as pd
from sklearn.impute import SimpleImputer


def load_cna_dataset(
    feature_path: str | Path,
    clinical_path: str | Path,
    excluded_tumor_types: tuple[str, ...] = ("Low-Grade Glioma",),
) -> tuple[pd.DataFrame, pd.Series]:
    """Join log2 CNA features to clinical labels, matching the source notebooks."""
    for path in (feature_path, clinical_path):
        if not Path(path).is_file():
            raise FileNotFoundError(f"Required dataset file not found: {path}")
    features = pd.read_csv(feature_path, sep="\t")
    if "Entrez_Gene_Id" not in features or "Hugo_Symbol" not in features:
        raise ValueError("CNA table must contain Entrez_Gene_Id and Hugo_Symbol columns")
    features = features.dropna(subset=["Entrez_Gene_Id"]).drop(columns=["Hugo_Symbol"])
    clinical = pd.read_csv(clinical_path, comment="#", index_col=0, sep="\t")
    if not {"SAMPLE_ID", "TUMOR_TYPE"}.issubset(clinical.columns):
        raise ValueError("Clinical table must contain SAMPLE_ID and TUMOR_TYPE")

    gene_data = features.transpose()
    gene_data.columns = gene_data.iloc[0]
    gene_data = gene_data.iloc[1:]
    labels = clinical[["SAMPLE_ID", "TUMOR_TYPE"]]
    merged = gene_data.merge(labels, left_index=True, right_on="SAMPLE_ID", how="inner")
    merged = merged.loc[:, ~merged.columns.duplicated()]
    merged = merged.dropna(subset=["TUMOR_TYPE"])
    merged = merged.loc[~merged["TUMOR_TYPE"].isin(excluded_tumor_types)].copy()
    feature_columns = [c for c in merged.columns if c not in ("SAMPLE_ID", "TUMOR_TYPE")]
    X = pd.DataFrame(
        SimpleImputer(strategy="mean").fit_transform(merged[feature_columns]),
        columns=feature_columns,
        index=merged.index,
    ).apply(pd.to_numeric, errors="raise")
    # The original notebooks convert log2 CNA values back to linear scale.
    X = 2.0**X
    return X, merged["TUMOR_TYPE"].reset_index(drop=True)


"""Feature selection routines used by the original analyses."""
import numpy as np
import pandas as pd
from sklearn.ensemble import RandomForestClassifier
from sklearn.feature_selection import SelectFromModel


def select_features_mrmr(X, y, max_features: int = 10, random_state: int = 42):
    """Return MRMR column indices using skfeature-chappers' implementation."""
    try:
        from skfeature.function.information_theoretical_based import MRMR
    except ImportError as exc:
        raise RuntimeError(
            "MRMR requires the optional `skfeature-chappers` dependency; install project dependencies."
        ) from exc
    values = np.asarray(X)
    indices = MRMR.mrmr(
        values,
        np.asarray(y),
        mode="index",
        n_selected_features=min(max_features, values.shape[1]),
    )
    return np.asarray(indices, dtype=int)


def select_features_random_forest(X, y, n_estimators: int = 100, random_state: int = 42):
    """Select features by the source notebooks' RandomForest SelectFromModel step."""
    selector = SelectFromModel(
        RandomForestClassifier(n_estimators=n_estimators, random_state=random_state)
    ).fit(X, y)
    support = selector.get_support()
    # SelectFromModel can select none on small data; retain the highest-importance feature.
    if not support.any():
        support[np.argmax(selector.estimator_.feature_importances_)] = True
    return selector.transform(X), support


"""Reproducible classification experiments from the archived notebooks."""
from pathlib import Path
import json

import numpy as np
import yaml
from sklearn.decomposition import FastICA
from sklearn.ensemble import (
    AdaBoostClassifier, GradientBoostingClassifier, RandomForestClassifier,
)
from sklearn.metrics import accuracy_score, classification_report, confusion_matrix
from sklearn.model_selection import GridSearchCV, StratifiedKFold, cross_val_score, train_test_split
from sklearn.multiclass import OneVsRestClassifier
from sklearn.neural_network import MLPClassifier
from sklearn.preprocessing import LabelEncoder, normalize
from sklearn.svm import SVC
from sklearn.tree import DecisionTreeClassifier



def load_config(config_path="configs/config.yml"):
    path = Path(config_path)
    if not path.is_absolute():
        path = Path(__file__).resolve().parents[1] / path
    with path.open() as stream:
        return yaml.safe_load(stream)


def run_classification(config_path="configs/config.yml", classes=3, cohort="three"):
    """Run CNA preparation, RF feature selection, ICA and model evaluation."""
    config = load_config(config_path)
    paths = config["data"]
    exclusions = paths.get("cohorts", {}).get(cohort, {}).get(
        "excluded_tumor_types", paths.get("excluded_tumor_types", [])
    )
    X, labels = load_cna_dataset(paths["features"], paths["clinical"], tuple(exclusions))
    included = config["data"].get("included_tumor_types")
    if included:
        keep = labels.isin(included)
        X, labels = X.loc[keep].reset_index(drop=True), labels.loc[keep].reset_index(drop=True)
    y = LabelEncoder().fit_transform(labels)
    if len(np.unique(y)) < classes:
        raise ValueError(f"Requested {classes} classes, but data contains {len(np.unique(y))}.")
    settings = config["analysis"]
    X_selected, support = select_features_random_forest(
        X, y, settings["feature_selection_estimators"], settings["random_state"]
    )
    components = min(settings["ica_components"], X_selected.shape[1], X_selected.shape[0] - 1)
    X_ready = normalize(FastICA(n_components=components, random_state=settings["random_state"]).fit_transform(X_selected))
    X_train, X_test, y_train, y_test = train_test_split(
        X_ready, y, test_size=settings["test_size"], shuffle=True,
        random_state=settings["random_state"], stratify=y,
    )
    folds = min(settings["cv_folds"], int(np.bincount(y_train).min()))
    if folds < 2:
        raise ValueError("At least two training samples per class are required for cross-validation.")
    cv = StratifiedKFold(n_splits=folds, shuffle=True, random_state=settings["random_state"])
    # Preserve the source analyses' candidate estimators and principal hyperparameters.
    models = {
        "SVM": SVC(kernel="linear", gamma=1, C=1),
        "Random Forest": RandomForestClassifier(max_leaf_nodes=5, max_depth=10, n_estimators=500, max_features="sqrt", criterion="entropy", random_state=settings["random_state"]),
        "Decision Tree": DecisionTreeClassifier(max_leaf_nodes=12, random_state=42, max_depth=10),
        "Gradient Boosting": GradientBoostingClassifier(n_estimators=1000, max_leaf_nodes=7, max_depth=10, random_state=42, learning_rate=.01),
        "AdaBoost": AdaBoostClassifier(estimator=DecisionTreeClassifier(max_depth=12, max_leaf_nodes=7), n_estimators=1000, random_state=42, learning_rate=.01),
        "One-vs-Rest MLP": OneVsRestClassifier(MLPClassifier(hidden_layer_sizes=(100,)*5, random_state=42, max_iter=500)),
        "One-vs-Rest Random Forest": OneVsRestClassifier(RandomForestClassifier(n_estimators=100, criterion="entropy", random_state=42)),
    }
    if settings.get("include_xgboost", False):
        from xgboost import XGBClassifier
        models["XGBoost"] = XGBClassifier(n_estimators=1000, max_depth=6, random_state=0)
    results = {}
    for name, model in models.items():
        scores = cross_val_score(model, X_train, y_train, cv=cv)
        model.fit(X_train, y_train)
        prediction = model.predict(X_test)
        results[name] = {
            "cv_accuracy": float(scores.mean()),
            "test_accuracy": float(accuracy_score(y_test, prediction)),
            "confusion_matrix": confusion_matrix(y_test, prediction).tolist(),
            "classification_report": classification_report(y_test, prediction, zero_division=0, output_dict=True),
        }
    results["metadata"] = {"samples": len(y), "selected_features": int(support.sum()), "ica_components": components, "cv_folds": folds}
    output = Path(config["output"]["results"])
    output.parent.mkdir(parents=True, exist_ok=True)
    output.write_text(json.dumps(results, indent=2))
    print(f"Saved evaluation results to {output}")
    return results


def run_svm_grid_search(config_path="configs/config.yml", cohort="three"):
    """Run the SVC grid search retained from both classification notebooks."""
    config = load_config(config_path)
    paths, settings = config["data"], config["analysis"]
    exclusions = paths.get("cohorts", {}).get(cohort, {}).get(
        "excluded_tumor_types", paths.get("excluded_tumor_types", [])
    )
    X, labels = load_cna_dataset(paths["features"], paths["clinical"], tuple(exclusions))
    included = paths.get("included_tumor_types")
    if included:
        keep = labels.isin(included)
        X, labels = X.loc[keep].reset_index(drop=True), labels.loc[keep].reset_index(drop=True)
    y = LabelEncoder().fit_transform(labels)
    X, _ = select_features_random_forest(X, y, settings["feature_selection_estimators"], settings["random_state"])
    X = normalize(FastICA(n_components=min(settings["ica_components"], X.shape[1], X.shape[0]-1), random_state=settings["random_state"]).fit_transform(X))
    search = GridSearchCV(SVC(gamma="auto", C=1), {
        "C": [10**x for x in range(5)], "kernel": ("linear", "rbf"),
        "gamma": [1/(10**x) for x in range(5)],
    }, cv=StratifiedKFold(n_splits=min(settings["cv_folds"], int(np.bincount(y).min())), shuffle=True, random_state=settings["random_state"]))
    search.fit(X, y)
    print(f"Best parameters: {search.best_params_}; CV accuracy: {search.best_score_:.4f}")
    return search


"""Cross-validated MRMR + LinearSVC evaluation from the archived sketch."""
import numpy as np
from sklearn.metrics import accuracy_score
from sklearn.model_selection import KFold
from sklearn.svm import LinearSVC


def evaluate_mrmr(X, y, n_splits=10, n_features=10, random_state=42):
    X, y = np.asarray(X), np.asarray(y)
    scores = []
    for train, test in KFold(n_splits=n_splits, shuffle=True, random_state=random_state).split(X):
        indices = select_features_mrmr(X[train], y[train], n_features)
        model = LinearSVC(random_state=random_state).fit(X[train][:, indices], y[train])
        scores.append(accuracy_score(y[test], model.predict(X[test][:, indices])))
    return np.asarray(scores)
