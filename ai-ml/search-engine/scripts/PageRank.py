# Python implementation of PageRank algorithm
import numpy as np

def compute_pagerank(transition_matrix, damping_factor=0.85, max_iter=100, tol=1e-4):
    """
    Computes PageRank scores given a transition probability matrix.
    """
    n = transition_matrix.shape[0]
    r = np.ones(n) / n
    teleport = np.ones(n) / n * (1 - damping_factor)
    
    for _ in range(max_iter):
        r_next = teleport + damping_factor * np.dot(transition_matrix.T, r)
        if np.linalg.norm(r_next - r, ord=1) < tol:
            break
        r = r_next
    return r
