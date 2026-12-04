import csv
import hashlib
import os
from pathlib import Path
from typing import Any
from uuid import uuid4

import numpy as np

os.environ.setdefault("OMP_NUM_THREADS", "1")
os.environ.setdefault("OPENBLAS_NUM_THREADS", "1")
os.environ.setdefault("MKL_NUM_THREADS", "1")

from stratum.ml.domain import ALLOWED_STRATEGIES, FEATURE_SCHEMA_VERSION, PARAM_RANGES, TARGETS
from stratum.simulation import (
    ENGINE_VERSION,
    AppServerConfig,
    CacheConfig,
    DatabaseConfig,
    EdgeSpec,
    LoadBalancerConfig,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
    run_simulation,
)

NUMERIC_FEATURES = [
    "rate_rps",
    "app_count",
    "app_capacity",
    "app_service_time_s",
    "cache_capacity",
    "cache_hit_probability",
    "db_capacity",
    "db_service_time_s",
    "network_latency_s",
]
CATEGORICAL_FEATURES = ["strategy"]
DATASET_VERSION = "1.0"


def sha256_file(path: Path) -> str:
    h = hashlib.sha256()
    with path.open("rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def build_topology_from_features(feat: dict) -> TopologySpec:
    app_count = int(feat["app_count"])
    lat = float(feat["network_latency_s"])
    apps = [
        AppServerConfig(
            id=f"app-{i + 1}",
            capacity=int(feat["app_capacity"]),
            queue_capacity=20,
            service_time_s=float(feat["app_service_time_s"]),
            distribution="exponential",
        )
        for i in range(app_count)
    ]
    nodes = [
        TrafficSourceConfig(id="src-1", rate_rps=float(feat["rate_rps"]), distribution="poisson"),
        LoadBalancerConfig(id="lb-1", strategy=feat["strategy"]),
        *apps,
        CacheConfig(
            id="cache-1",
            capacity=int(feat["cache_capacity"]),
            queue_capacity=50,
            hit_probability=float(feat["cache_hit_probability"]),
            lookup_time_s=0.004,
        ),
        DatabaseConfig(
            id="db-1",
            capacity=int(feat["db_capacity"]),
            queue_capacity=50,
            service_time_s=float(feat["db_service_time_s"]),
            distribution="exponential",
        ),
    ]
    edges = [
        EdgeSpec(id="e-src-lb", source="src-1", target="lb-1", latency_s=lat),
        *[EdgeSpec(id=f"e-lb-{a.id}", source="lb-1", target=a.id, latency_s=lat) for a in apps],
        *[EdgeSpec(id=f"e-{a.id}-cache", source=a.id, target="cache-1", latency_s=lat) for a in apps],
        EdgeSpec(id="e-cache-db", source="cache-1", target="db-1", latency_s=lat),
    ]
    return TopologySpec(nodes=nodes, edges=edges, request_timeout_s=10.0)


def generate_ml_dataset(
    artifact_dir: Path,
    *,
    num_configs: int = 40,
    replications_per_config: int = 2,
    seed: int = 2026,
    duration_s: float = 15.0,
    warmup_s: float = 3.0,
) -> dict:
    """Generate a reproducible SimPy dataset in bounded parameter ranges."""
    artifact_dir.mkdir(parents=True, exist_ok=True)
    rng = np.random.default_rng(seed)
    strategies = sorted(ALLOWED_STRATEGIES)

    rows: list[dict] = []
    excluded_undefined = 0

    for cfg_idx in range(num_configs):
        feat = {
            "rate_rps": round(float(rng.uniform(*PARAM_RANGES["rate_rps"])), 2),
            "app_count": int(rng.integers(1, 5)),
            "app_capacity": int(rng.integers(1, 9)),
            "app_service_time_s": round(float(rng.uniform(*PARAM_RANGES["app_service_time_s"])), 4),
            "cache_capacity": int(rng.integers(10, 101)),
            "cache_hit_probability": round(float(rng.uniform(*PARAM_RANGES["cache_hit_probability"])), 3),
            "db_capacity": int(rng.integers(1, 17)),
            "db_service_time_s": round(float(rng.uniform(*PARAM_RANGES["db_service_time_s"])), 4),
            "network_latency_s": round(float(rng.uniform(*PARAM_RANGES["network_latency_s"])), 4),
            "strategy": strategies[int(rng.integers(0, len(strategies)))],
        }
        topo = build_topology_from_features(feat)
        group_id = f"cfg-{cfg_idx:04d}"

        for rep in range(replications_per_config):
            sim_seed = seed * 100 + cfg_idx * 10 + rep
            res = run_simulation(
                topo,
                SimulationConfig(
                    duration_s=duration_s,
                    warmup_s=warmup_s,
                    drain_s=2.0,
                    seed=sim_seed,
                    record_time_series=False,
                ),
            )
            if res.mean_latency_s is None or res.p95_latency_s is None:
                excluded_undefined += 1
                continue
            rows.append(
                {
                    **feat,
                    "config_group_id": group_id,
                    "sim_seed": sim_seed,
                    "mean_latency_s": res.mean_latency_s,
                    "p95_latency_s": res.p95_latency_s,
                    "throughput_rps": res.throughput_rps,
                }
            )

    dataset_id = str(uuid4())
    csv_path = artifact_dir / f"dataset_{dataset_id}.csv"
    fieldnames = [
        *NUMERIC_FEATURES,
        *CATEGORICAL_FEATURES,
        "config_group_id",
        "sim_seed",
        "mean_latency_s",
        "p95_latency_s",
        "throughput_rps",
    ]
    with csv_path.open("w", encoding="utf-8", newline="") as fh:
        writer = csv.DictWriter(fh, fieldnames=fieldnames)
        writer.writeheader()
        writer.writerows(rows)
    checksum = sha256_file(csv_path)

    return {
        "id": dataset_id,
        "datasetVersion": DATASET_VERSION,
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "engineVersion": ENGINE_VERSION,
        "seed": seed,
        "numConfigs": num_configs,
        "replicationsPerConfig": replications_per_config,
        "rowCount": len(rows),
        "excludedUndefinedRows": excluded_undefined,
        "artifactPath": str(csv_path),
        "sha256": checksum,
    }


def _make_preprocessor() -> Any:
    from sklearn.compose import ColumnTransformer
    from sklearn.preprocessing import OneHotEncoder, StandardScaler

    return ColumnTransformer(
        transformers=[
            ("num", StandardScaler(), NUMERIC_FEATURES),
            ("cat", OneHotEncoder(handle_unknown="ignore"), CATEGORICAL_FEATURES),
        ]
    )


def _candidate_estimators(seed: int) -> dict[str, object]:
    from sklearn.dummy import DummyRegressor
    from sklearn.ensemble import GradientBoostingRegressor, RandomForestRegressor
    from sklearn.linear_model import Ridge

    return {
        "dummy": DummyRegressor(strategy="median"),
        "linear": Ridge(alpha=1.0),
        "random_forest": RandomForestRegressor(n_estimators=80, random_state=seed, n_jobs=1),
        "gradient_boosting": GradientBoostingRegressor(n_estimators=80, random_state=seed),
    }


def train_and_evaluate_models(
    dataset_path: Path,
    artifact_dir: Path,
    *,
    dataset_id: str,
    seed: int = 2026,
) -> dict:
    """Group-aware 70/15/15 split, fit on train only, select on val, evaluate once on test."""
    import joblib
    import pandas as pd
    from sklearn.metrics import mean_absolute_error, r2_score, root_mean_squared_error
    from sklearn.model_selection import GroupShuffleSplit
    from sklearn.pipeline import Pipeline

    df = pd.read_csv(dataset_path)
    if len(df) < 15 or len(df["config_group_id"].unique()) < 6:
        raise ValueError("Dataset too small for 70/15/15 group-aware splitting.")

    feature_cols = NUMERIC_FEATURES + CATEGORICAL_FEATURES
    X = df[feature_cols]
    groups = df["config_group_id"]

    # 70% train, 30% temp (15% val, 15% test)
    gss1 = GroupShuffleSplit(n_splits=1, test_size=0.30, random_state=seed)
    train_idx, temp_idx = next(gss1.split(X, groups=groups))

    X_temp = X.iloc[temp_idx]
    groups_temp = groups.iloc[temp_idx]
    gss2 = GroupShuffleSplit(n_splits=1, test_size=0.50, random_state=seed + 1)
    val_rel, test_rel = next(gss2.split(X_temp, groups=groups_temp))
    val_idx = temp_idx[val_rel]
    test_idx = temp_idx[test_rel]

    # Verify strict group disjointness
    g_train = set(groups.iloc[train_idx])
    g_val = set(groups.iloc[val_idx])
    g_test = set(groups.iloc[test_idx])
    assert g_train.isdisjoint(g_val) and g_train.isdisjoint(g_test) and g_val.isdisjoint(g_test)

    X_train, X_val, X_test = X.iloc[train_idx], X.iloc[val_idx], X.iloc[test_idx]

    trained_pipelines: dict[str, Pipeline] = {}
    evaluations: dict[str, dict] = {}
    selected_models: dict[str, str] = {}
    test_scatter: dict[str, list[dict]] = {}

    for target in TARGETS:
        y_train = df[target].iloc[train_idx].to_numpy()
        y_val = df[target].iloc[val_idx].to_numpy()
        y_test = df[target].iloc[test_idx].to_numpy()

        val_scores: dict[str, dict] = {}
        fitted_candidates: dict[str, Pipeline] = {}

        for name, est in _candidate_estimators(seed).items():
            pipe = Pipeline([("prep", _make_preprocessor()), ("model", est)])
            pipe.fit(X_train, y_train)
            preds_val = pipe.predict(X_val)
            val_scores[name] = {
                "mae": float(mean_absolute_error(y_val, preds_val)),
                "rmse": float(root_mean_squared_error(y_val, preds_val)),
                "r2": float(r2_score(y_val, preds_val)),
            }
            fitted_candidates[name] = pipe

        dummy_rmse = val_scores["dummy"]["rmse"]
        non_dummy = [k for k in val_scores if k != "dummy"]
        best_name = min(non_dummy, key=lambda k: val_scores[k]["rmse"])
        best_pipe = fitted_candidates[best_name]
        beats_baseline = val_scores[best_name]["rmse"] < dummy_rmse

        preds_test = best_pipe.predict(X_test)
        test_metrics = {
            "mae": float(mean_absolute_error(y_test, preds_test)),
            "rmse": float(root_mean_squared_error(y_test, preds_test)),
            "r2": float(r2_score(y_test, preds_test)),
        }
        passed_acceptance = bool(beats_baseline and test_metrics["r2"] >= 0.50)

        trained_pipelines[target] = best_pipe
        selected_models[target] = best_name
        evaluations[target] = {
            "validation": val_scores,
            "selectedModel": best_name,
            "beatsDummyBaseline": beats_baseline,
            "passedAcceptance": passed_acceptance,
            "test": test_metrics,
        }
        test_scatter[target] = [
            {"actual": float(a), "predicted": float(p)}
            for a, p in zip(y_test[:50], preds_test[:50], strict=True)
        ]

    artifact_dir.mkdir(parents=True, exist_ok=True)
    model_id = str(uuid4())
    bundle_path = artifact_dir / f"model_{model_id}.joblib"
    joblib.dump(
        {
            "model_id": model_id,
            "feature_schema_version": FEATURE_SCHEMA_VERSION,
            "pipelines": trained_pipelines,
        },
        bundle_path,
    )
    bundle_sha = sha256_file(bundle_path)

    return {
        "id": model_id,
        "datasetId": dataset_id,
        "featureSchemaVersion": FEATURE_SCHEMA_VERSION,
        "splitCounts": {
            "train": int(len(train_idx)),
            "validation": int(len(val_idx)),
            "test": int(len(test_idx)),
        },
        "selectedModels": selected_models,
        "evaluations": evaluations,
        "testScatter": test_scatter,
        "artifactPath": str(bundle_path),
        "sha256": bundle_sha,
    }


def load_verified_model_bundle(bundle_path: Path, expected_sha256: str) -> dict:
    import joblib

    if not bundle_path.exists():
        raise FileNotFoundError(f"Model artifact missing: {bundle_path}")
    actual_sha = sha256_file(bundle_path)
    if actual_sha != expected_sha256:
        raise ValueError("Model artifact checksum mismatch; refusing to load untrusted file.")
    return joblib.load(bundle_path)


def predict_from_bundle(bundle: dict, features: dict[str, float | str]) -> dict[str, float]:
    import pandas as pd

    df = pd.DataFrame([features])[NUMERIC_FEATURES + CATEGORICAL_FEATURES]
    pipelines: dict[str, Any] = bundle["pipelines"]
    return {
        target: max(0.0, float(pipelines[target].predict(df)[0]))
        for target in TARGETS
    }
