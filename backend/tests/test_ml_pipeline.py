from pathlib import Path

import pandas as pd
import pytest

from stratum.ml.domain import check_prediction_eligibility
from stratum.ml.pipeline import (
    build_topology_from_features,
    generate_ml_dataset,
    load_verified_model_bundle,
    predict_from_bundle,
    train_and_evaluate_models,
)
from stratum.simulation import (
    AppServerConfig,
    DatabaseConfig,
    EdgeSpec,
    FailureEventSpec,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
)


def test_eligibility_accepts_valid_domain_and_abstains_on_ood_or_failures():
    valid_feat = {
        "rate_rps": 20.0,
        "app_count": 2,
        "app_capacity": 4,
        "app_service_time_s": 0.05,
        "cache_capacity": 50,
        "cache_hit_probability": 0.8,
        "db_capacity": 4,
        "db_service_time_s": 0.05,
        "network_latency_s": 0.005,
        "strategy": "round_robin",
    }
    valid_topo = build_topology_from_features(valid_feat)
    res_ok = check_prediction_eligibility(valid_topo)
    assert res_ok.eligible is True
    assert res_ok.features is not None

    # Abstain on failure events
    res_fail = check_prediction_eligibility(
        valid_topo,
        SimulationConfig(
            duration_s=5.0,
            seed=1,
            failure_events=[
                FailureEventSpec(id="f1", kind="component_outage", target_id="db-1", start_s=1.0, duration_s=1.0)
            ],
        ),
    )
    assert res_fail.eligible is False
    assert any("failure" in r.lower() for r in res_fail.reasons)

    # Abstain on OOD rate_rps (500 > 80)
    ood_topo = build_topology_from_features({**valid_feat, "rate_rps": 500.0})
    res_ood = check_prediction_eligibility(ood_topo)
    assert res_ood.eligible is False

    # Abstain on unsupported topology (missing LB & Cache)
    slice_topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src", rate_rps=5.0, distribution="poisson"),
            AppServerConfig(id="app", capacity=2, queue_capacity=5, service_time_s=0.05),
            DatabaseConfig(id="db", capacity=2, queue_capacity=5, service_time_s=0.05),
        ],
        edges=[EdgeSpec(id="e1", source="src", target="app"), EdgeSpec(id="e2", source="app", target="db")],
    )
    assert check_prediction_eligibility(slice_topo).eligible is False


def test_dataset_reproducibility_training_and_checksum_integrity(tmp_path: Path):
    ds1 = generate_ml_dataset(tmp_path / "d1", num_configs=30, replications_per_config=2, seed=42, duration_s=6.0, warmup_s=1.0)
    ds2 = generate_ml_dataset(tmp_path / "d2", num_configs=30, replications_per_config=2, seed=42, duration_s=6.0, warmup_s=1.0)

    df1 = pd.read_csv(ds1["artifactPath"])
    df2 = pd.read_csv(ds2["artifactPath"])
    pd.testing.assert_frame_equal(df1, df2)
    assert ds1["rowCount"] == 60

    model_meta = train_and_evaluate_models(
        Path(ds1["artifactPath"]),
        tmp_path / "models",
        dataset_id=ds1["id"],
        seed=42,
    )
    assert model_meta["splitCounts"]["train"] + model_meta["splitCounts"]["validation"] + model_meta["splitCounts"]["test"] == 60
    # Throughput model should beat Dummy baseline
    assert model_meta["evaluations"]["throughput_rps"]["beatsDummyBaseline"] is True

    # Verified load & predict
    bundle = load_verified_model_bundle(Path(model_meta["artifactPath"]), model_meta["sha256"])
    preds = predict_from_bundle(
        bundle,
        {
            "rate_rps": 20.0,
            "app_count": 2.0,
            "app_capacity": 4.0,
            "app_service_time_s": 0.05,
            "cache_capacity": 50.0,
            "cache_hit_probability": 0.8,
            "db_capacity": 4.0,
            "db_service_time_s": 0.05,
            "network_latency_s": 0.005,
            "strategy": "round_robin",
        },
    )
    assert preds["throughput_rps"] > 0
    assert preds["mean_latency_s"] >= 0

    # Tampered artifact checksum must be rejected
    with pytest.raises(ValueError, match="checksum"):
        load_verified_model_bundle(Path(model_meta["artifactPath"]), "0" * 64)
