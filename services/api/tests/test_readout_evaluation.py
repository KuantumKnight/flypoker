from training.train_readouts import action_is_legal
from training.evaluate_readouts import build_pokerkit_corpus, grouped_split


def test_pokerkit_evaluation_samples_legal_states_and_teacher_actions():
    states, actions, sizes, groups = build_pokerkit_corpus(16, 20260923)

    assert len(states) == len(actions) == len(sizes) == len(groups)
    assert set(groups.tolist()) == set(range(16))
    assert all(action_is_legal(action, state.legal_actions) for state, action in zip(states, actions, strict=True))
    assert all("opponent_hole_cards" not in state.__dataclass_fields__ for state in states)
    assert any(state.public_action_history for state in states)


def test_grouped_holdout_keeps_complete_hands_on_one_side():
    states, actions, _, groups = build_pokerkit_corpus(32, 20260924)
    train_indices, test_indices = grouped_split(actions, groups, 20260924)

    assert len(states) == len(actions)
    assert set(groups[train_indices].tolist()).isdisjoint(set(groups[test_indices].tolist()))
