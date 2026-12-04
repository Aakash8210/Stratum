import csv
import io
import json
from types import SimpleNamespace

from stratum.cost import default_pricing_catalog
from stratum.optimization import OptimizationConstraints, run_optimization_study
from stratum.reporting import (
    compare_experiments,
    export_report_csv,
    export_report_html,
    export_report_json,
    sanitize_csv_cell,
)
from stratum.simulation import (
    AppServerConfig,
    EdgeSpec,
    LoadBalancerConfig,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
)


def test_compare_experiments_deltas_and_warnings():
    baseline_exp = {
        "_id": "exp-base",
        "architectureVersionId": "ver-1",
        "inputSnapshot": {"config": {"duration_s": 10.0, "warmup_s": 0.0, "drain_s": 0.0}},
    }
    baseline_res = {
        "mean_latency_s": 0.10,
        "p95_latency_s": 0.20,
        "throughput_rps": 50.0,
        "success_rate": 0.90,
        "cost_estimate": {"monthly_estimated_cost": "100.00"},
        "bottlenecks": [{"title": "CPU high"}],
    }
    candidate_exp = {
        "_id": "exp-cand",
        "architectureVersionId": "ver-2",
        "inputSnapshot": {"config": {"duration_s": 20.0, "warmup_s": 2.0, "drain_s": 0.0}},
    }
    candidate_res = {
        "mean_latency_s": 0.05,
        "p95_latency_s": 0.10,
        "throughput_rps": 75.0,
        "success_rate": 0.99,
        "cost_estimate": {},
        "bottlenecks": [],
    }

    cmp_out = compare_experiments(baseline_exp, baseline_res, candidate_exp, candidate_res)
    assert cmp_out["baselineExperimentId"] == "exp-base"
    assert cmp_out["candidateExperimentId"] == "exp-cand"
    assert len(cmp_out["warnings"]) == 3
    assert any("Observation windows" in w for w in cmp_out["warnings"])
    assert any("different architecture versions" in w for w in cmp_out["warnings"])
    assert any("Cost comparison is incomplete" in w for w in cmp_out["warnings"])

    m = cmp_out["metrics"]
    assert abs(m["mean_latency_s"]["absolute"] - (-0.05)) < 1e-9
    assert abs(m["mean_latency_s"]["relative_pct"] - (-50.0)) < 1e-9
    assert abs(m["throughput_rps"]["absolute"] - 25.0) < 1e-9
    assert abs(m["throughput_rps"]["relative_pct"] - 50.0) < 1e-9
    assert m["monthly_cost_usd"]["absolute"] is None
    assert m["bottleneck_count"]["absolute"] == -1.0


def test_sanitize_csv_cell_and_export_csv():
    assert sanitize_csv_cell("=CMD()") == "'=CMD()"
    assert sanitize_csv_cell("+1+1") == "'+1+1"
    assert sanitize_csv_cell("-A1") == "'-A1"
    assert sanitize_csv_cell("@SUM(A1)") == "'@SUM(A1)"
    assert sanitize_csv_cell("\tbad") == "'\tbad"
    assert sanitize_csv_cell("-0.42") == "-0.42"

    payload = {
        "createdAt": "2026-12-03T12:00:00Z",
        "project": {"id": "p1", "name": "=HYPERLINK(\"http://evil\")"},
        "architecture": {"version": 1, "name": "v1", "nodes": []},
        "experiment": {"id": "e1", "seed": 42, "engineVersion": "0.1.0", "inputHash": "abcdef1234567890"},
        "result": {
            "generated": 100,
            "successful": 99,
            "rejected": 1,
            "failed": 0,
            "timed_out": 0,
            "unfinished": 0,
            "throughput_rps": 10.0,
            "mean_latency_s": 0.05,
            "p95_latency_s": 0.09,
            "cost_estimate": {"monthly_estimated_cost": "120.00", "currency": "USD", "source": "+evil"},
            "components": {"web": {"utilization": 0.5, "arrivals": 100, "node_type": "app_server"}},
        },
    }
    csv_text = export_report_csv(payload)
    rows = list(csv.reader(io.StringIO(csv_text)))
    assert rows[0] == ["Section", "Key", "Value", "Unit/Notes"]
    proj_row = next(r for r in rows if r[1] == "Project")
    assert proj_row[2].startswith("'=")
    cost_src_row = next(r for r in rows if r[1] == "Pricing Source")
    assert cost_src_row[2].startswith("'+")


def test_export_report_html_escapes_xss_and_has_print_css():
    payload = {
        "createdAt": "2026-12-03T12:00:00Z",
        "project": {"id": "p1", "name": "<script>alert(1)</script>"},
        "architecture": {"version": 1, "name": "<b>v1</b>", "nodes": [{"id": "n1", "type": "app_server"}]},
        "experiment": {"id": "e1", "seed": 7, "engineVersion": "0.1.0", "inputHash": "hash123"},
        "result": {
            "generated": 50,
            "successful": 50,
            "rejected": 0,
            "failed": 0,
            "timed_out": 0,
            "unfinished": 0,
            "throughput_rps": 5.0,
            "mean_latency_s": 0.02,
            "p95_latency_s": 0.04,
            "cost_estimate": {"monthly_estimated_cost": "50.00", "currency": "USD", "source": "Catalog"},
            "bottlenecks": [{"severity": "high", "title": "<img src=x onerror=alert(2)>", "explanation": "saturated"}],
            "components": {
                "n1": {"node_type": "app_server", "arrivals": 50, "completed": 50, "rejected": 0, "utilization": 0.4}
            },
        },
    }
    html_out = export_report_html(payload)
    assert "<script>alert(1)</script>" not in html_out
    assert "&lt;script&gt;alert(1)&lt;/script&gt;" in html_out
    assert "<img src=x onerror=alert(2)>" not in html_out
    assert "@media print" in html_out


def test_export_report_json_round_trip():
    payload = {"b": 2, "a": {"x": 1}}
    raw = export_report_json(payload)
    assert json.loads(raw) == payload
    assert raw.index('"a"') < raw.index('"b"')


def test_optimization_inconclusive_when_ci_upper_exceeds_latency_bound(monkeypatch):
    topo = TopologySpec(
        nodes=[
            TrafficSourceConfig(id="src-1", rate_rps=5.0, distribution="poisson"),
            LoadBalancerConfig(id="entry", strategy="round_robin"),
            AppServerConfig(id="app1", capacity=2, queue_capacity=10, service_time_s=0.05),
        ],
        edges=[
            EdgeSpec(id="e0", source="src-1", target="entry"),
            EdgeSpec(id="e1", source="entry", target="app1"),
        ],
    )
    base_cfg = SimulationConfig(duration_s=5.0, seed=1)
    catalog = default_pricing_catalog()

    # Screening seeds [101, 102, 103] pass easily (p95=0.08 <= 0.10),
    # while validation seeds [201..220] have mean ~0.095 <= 0.10 but high variance so ci_upper > 0.10.
    def fake_run_sim(t, cfg):
        if cfg.seed in (101, 102, 103):
            p95 = 0.08
        else:
            p95 = 0.06 if cfg.seed % 2 == 0 else 0.13
        return SimpleNamespace(
            duration_s=cfg.duration_s,
            successful=25,
            p95_latency_s=p95,
            throughput_rps=5.0,
            success_rate=1.0,
            components={
                n["id"]: SimpleNamespace(utilization=0.3, arrivals=25, completed=25, rejected=0)
                for n in t.model_dump()["nodes"]
            },
        )

    monkeypatch.setattr("stratum.optimization.run_simulation", fake_run_sim)

    res = run_optimization_study(
        topology=topo,
        base_config=base_cfg,
        catalog=catalog,
        constraints=OptimizationConstraints(
            max_p95_latency_s=0.10,
            min_p95_samples_per_replication=20,
        ),
    )
    assert res.status == "inconclusive_validation"
    assert res.recommended_validation is not None
    assert res.recommended_validation.p95_latency_s.mean is not None
    assert res.recommended_validation.p95_latency_s.mean <= 0.10
    assert res.recommended_validation.p95_latency_s.ci_upper is not None
    assert res.recommended_validation.p95_latency_s.ci_upper > 0.10
