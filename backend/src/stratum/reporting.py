import csv
import html
import io
import json


def sanitize_csv_cell(val: object) -> str:
    """Neutralize CSV formula injection (OWASP) while preserving numeric/text data."""
    s = "" if val is None else str(val)
    if s and s[0] in ("=", "+", "-", "@", "\t", "\r"):
        # Allow negative numbers like -0.42
        if s[0] == "-":
            try:
                float(s)
                return s
            except ValueError:
                pass
        return f"'{s}"
    return s


def _delta(base: float | None, cand: float | None) -> dict:
    if base is None or cand is None:
        return {"baseline": base, "candidate": cand, "absolute": None, "relative_pct": None}
    diff = cand - base
    rel = (diff / base * 100.0) if abs(base) > 1e-12 else None
    return {
        "baseline": base,
        "candidate": cand,
        "absolute": diff,
        "relative_pct": rel,
    }


def compare_experiments(
    baseline_exp: dict,
    baseline_res: dict,
    candidate_exp: dict,
    candidate_res: dict,
) -> dict:
    warnings: list[str] = []
    b_cfg = baseline_exp.get("inputSnapshot", {}).get("config", {})
    c_cfg = candidate_exp.get("inputSnapshot", {}).get("config", {})
    if (
        b_cfg.get("duration_s") != c_cfg.get("duration_s")
        or b_cfg.get("warmup_s", 0.0) != c_cfg.get("warmup_s", 0.0)
        or b_cfg.get("drain_s", 0.0) != c_cfg.get("drain_s", 0.0)
    ):
        warnings.append(
            "Observation windows (duration_s, warmup_s, or drain_s) differ between baseline and candidate."
        )
    if baseline_exp.get("architectureVersionId") != candidate_exp.get("architectureVersionId"):
        warnings.append("Experiments use different architecture versions.")

    b_cost = baseline_res.get("cost_estimate", {}).get("monthly_estimated_cost")
    c_cost = candidate_res.get("cost_estimate", {}).get("monthly_estimated_cost")
    b_cost_f = float(b_cost) if b_cost is not None else None
    c_cost_f = float(c_cost) if c_cost is not None else None
    if b_cost_f is None or c_cost_f is None:
        warnings.append("Cost comparison is incomplete because one or both runs lack complete pricing.")

    return {
        "baselineExperimentId": baseline_exp["_id"],
        "candidateExperimentId": candidate_exp["_id"],
        "warnings": warnings,
        "metrics": {
            "mean_latency_s": _delta(baseline_res.get("mean_latency_s"), candidate_res.get("mean_latency_s")),
            "p95_latency_s": _delta(baseline_res.get("p95_latency_s"), candidate_res.get("p95_latency_s")),
            "throughput_rps": _delta(baseline_res.get("throughput_rps"), candidate_res.get("throughput_rps")),
            "success_rate": _delta(baseline_res.get("success_rate"), candidate_res.get("success_rate")),
            "monthly_cost_usd": _delta(b_cost_f, c_cost_f),
            "bottleneck_count": _delta(
                float(len(baseline_res.get("bottlenecks", []))),
                float(len(candidate_res.get("bottlenecks", []))),
            ),
        },
    }


def export_report_json(report_payload: dict) -> str:
    return json.dumps(report_payload, indent=2, sort_keys=True)


def export_report_csv(report_payload: dict) -> str:
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(["Section", "Key", "Value", "Unit/Notes"])

    proj = report_payload["project"]
    exp = report_payload["experiment"]
    res = report_payload["result"]

    rows = [
        ("Provenance", "Project", proj["name"], proj["id"]),
        ("Provenance", "Experiment ID", exp["id"], f"Seed {exp['seed']}"),
        ("Provenance", "Engine Version", exp["engineVersion"], f"Input Hash {exp['inputHash'][:12]}"),
        ("Performance", "Generated Requests", res.get("generated"), "requests"),
        ("Performance", "Successful Requests", res.get("successful"), "requests"),
        ("Performance", "Rejected Requests", res.get("rejected"), "requests"),
        ("Performance", "Failed Requests", res.get("failed"), "requests"),
        ("Performance", "Timed Out Requests", res.get("timed_out"), "requests"),
        ("Performance", "Unfinished Requests", res.get("unfinished"), "requests"),
        ("Performance", "Throughput", res.get("throughput_rps"), "req/s"),
        ("Performance", "Mean Latency", res.get("mean_latency_s"), "seconds"),
        ("Performance", "P95 Latency", res.get("p95_latency_s"), "seconds"),
    ]
    cost = res.get("cost_estimate") or {}
    rows.append(("Cost", "Monthly Estimated Cost", cost.get("monthly_estimated_cost"), cost.get("currency", "USD")))
    rows.append(("Cost", "Pricing Source", cost.get("source"), cost.get("effective_date", "")))

    for sec, k, v, u in rows:
        writer.writerow([sanitize_csv_cell(sec), sanitize_csv_cell(k), sanitize_csv_cell(v), sanitize_csv_cell(u)])

    for nid, comp in (res.get("components") or {}).items():
        writer.writerow(
            [
                "Component",
                sanitize_csv_cell(nid),
                sanitize_csv_cell(f"util={comp['utilization']:.4f}, arrivals={comp['arrivals']}"),
                sanitize_csv_cell(comp["node_type"]),
            ]
        )
    return buf.getvalue()


def export_report_html(report_payload: dict) -> str:
    e = html.escape
    proj = report_payload["project"]
    arch = report_payload["architecture"]
    exp = report_payload["experiment"]
    res = report_payload["result"]
    cost = res.get("cost_estimate") or {}
    bottlenecks = res.get("bottlenecks") or []

    nodes_rows = "".join(
        f"<tr><td>{e(str(n.get('id')))}</td><td>{e(str(n.get('type')))}</td>"
        f"<td>{e(json.dumps({k: v for k, v in n.items() if k not in ('id', 'type')}))}</td></tr>"
        for n in arch.get("nodes", [])
    )
    comp_rows = "".join(
        f"<tr><td>{e(nid)}</td><td>{e(c['node_type'])}</td><td>{c['arrivals']}</td>"
        f"<td>{c['completed']}</td><td>{c['rejected']}</td>"
        f"<td>{c['utilization'] * 100:.1f}%</td></tr>"
        for nid, c in (res.get("components") or {}).items()
    )
    bn_items = (
        "".join(f"<li><strong>{e(b['severity'].upper())}: {e(b['title'])}</strong> — {e(b['explanation'])}</li>" for b in bottlenecks)
        or "<li>No bottlenecks detected.</li>"
    )

    mean_ms = f"{res['mean_latency_s'] * 1000:.2f} ms" if res.get("mean_latency_s") is not None else "N/A"
    p95_ms = f"{res['p95_latency_s'] * 1000:.2f} ms" if res.get("p95_latency_s") is not None else "N/A"

    return f"""<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>STRATUM Report — {e(proj['name'])}</title>
<style>
  body {{ font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #111827; max-width: 960px; margin: 32px auto; padding: 0 20px; line-height: 1.5; }}
  h1, h2 {{ border-bottom: 1px solid #e5e7eb; padding-bottom: 6px; }}
  .meta {{ font-family: monospace; font-size: 12px; color: #4b5563; background: #f9fafb; padding: 12px; border: 1px solid #e5e7eb; border-radius: 6px; }}
  table {{ width: 100%; border-collapse: collapse; margin: 12px 0; font-size: 13px; }}
  th, td {{ border: 1px solid #e5e7eb; padding: 6px 10px; text-align: left; }}
  th {{ background: #f3f4f6; }}
  .btn-print {{ background: #111827; color: #fff; border: none; padding: 8px 14px; border-radius: 4px; cursor: pointer; font-size: 13px; }}
  @media print {{ .no-print {{ display: none; }} body {{ margin: 0; }} }}
</style>
</head>
<body>
  <div class="no-print" style="margin-bottom: 16px;">
    <button class="btn-print" onclick="window.print()">Print / Save as PDF</button>
  </div>
  <h1>STRATUM Engineering Report — {e(proj['name'])}</h1>
  <div class="meta">
    Experiment: {e(exp['id'])} | Architecture v{e(str(arch.get('version', '?')))} ({e(arch.get('name', ''))})<br/>
    Seed: {exp['seed']} | Engine: {e(exp['engineVersion'])} | Input Hash: {e(exp['inputHash'])}<br/>
    Generated: {e(report_payload['createdAt'])}
  </div>
  <h2>Architecture Components</h2>
  <table><thead><tr><th>ID</th><th>Type</th><th>Configuration</th></tr></thead><tbody>{nodes_rows}</tbody></table>
  <h2>Simulation Performance</h2>
  <table>
    <tbody>
      <tr><th>Generated / Successful</th><td>{res.get('generated')} / {res.get('successful')}</td><th>Rejected / Failed / Timed Out / Unfinished</th><td>{res.get('rejected')} / {res.get('failed')} / {res.get('timed_out')} / {res.get('unfinished')}</td></tr>
      <tr><th>Throughput</th><td>{res.get('throughput_rps', 0):.2f} req/s</td><th>Mean / P95 Latency</th><td>{e(mean_ms)} / {e(p95_ms)}</td></tr>
    </tbody>
  </table>
  <h2>Component Breakdown</h2>
  <table><thead><tr><th>Component</th><th>Type</th><th>Arrivals</th><th>Completed</th><th>Rejected</th><th>Occupancy</th></tr></thead><tbody>{comp_rows}</tbody></table>
  <h2>Cost Estimate</h2>
  <p>Monthly Estimated Cost: <strong>{e(str(cost.get('monthly_estimated_cost') or 'Incomplete'))} {e(str(cost.get('currency', 'USD')))}</strong> ({e(str(cost.get('monthly_hours', '730')))}h/mo) — Source: {e(str(cost.get('source', 'N/A')))}</p>
  <h2>Bottleneck Findings</h2>
  <ul>{bn_items}</ul>
  <h2>Limitations &amp; Provenance</h2>
  <p>Results are produced by discrete-event SimPy simulation under declared assumptions and illustrative educational pricing; they do not guarantee live cloud provider performance or billing.</p>
</body>
</html>"""
