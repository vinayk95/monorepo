from scripts.Pipeline import mine_gap_patterns, preprocess_tweet, significance_prune


def test_thesis_preprocessing():
    assert preprocess_tweet("RT @sam: Greeeat #camera https://x.test/a") == "Great camera"


def test_gap_constraint_and_order():
    data = [["a", "x", "b"], ["a", "x", "x", "b"], ["b", "a"]]
    patterns = mine_gap_patterns(data, min_support=1 / 3, max_gap=2)
    assert patterns[("a", "b")] == 1
    assert patterns[("b", "a")] == 1
    assert ("a", "b") not in mine_gap_patterns(data, 1 / 3, max_gap=1)


def test_pair_pruning_and_significance():
    sequences = [["camera", "quality"], ["camera", "quality"], ["battery", "life"]]
    patterns = mine_gap_patterns(sequences, min_support=2 / 3, max_gap=2)
    assert ("camera", "quality") in patterns
    assert ("battery", "life") not in patterns
    assert significance_prune({("a", "b"): 1, ("c",): 2}, 3, 2 / 3) == {("c",): 2}
