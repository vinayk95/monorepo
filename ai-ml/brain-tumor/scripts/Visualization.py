"""Optional PCA/KPCA and correlation plots retained from source notebooks."""
import matplotlib.pyplot as plt
import pandas as pd
from sklearn.decomposition import KernelPCA, PCA


def plot_feature_correlations(X):
    import seaborn as sns
    sns.heatmap(pd.DataFrame(X).corr(), cmap="RdYlGn", linewidths=.5)
    plt.show()


def plot_embedding(X, y, method="pca", components=3, degree=2, gamma=20):
    reducer = PCA(n_components=components) if method == "pca" else KernelPCA(
        n_components=components, kernel="poly", degree=degree, gamma=gamma
    )
    embedded = reducer.fit_transform(X)
    fig, axes = plt.subplots(components, components, squeeze=False)
    for row in range(components):
        for col in range(components):
            axes[row, col].scatter(embedded[:, row], embedded[:, col], c=y)
    plt.show()
    return embedded
