import asyncio
import multiprocessing
import signal
from uuid import uuid4

from stratum.bottlenecks import detect_bottlenecks
from stratum.config import Settings
from stratum.cost import PricingCatalogSpec, default_pricing_catalog, estimate_architecture_cost
from stratum.db import DatabaseManager
from stratum.job_queue import (
    DEFAULT_LEASE_TTL_S,
    WorkerLeaseManager,
    claim_next_job,
    heartbeat_job,
    publish_job_success,
    publish_job_terminal_state,
)
from stratum.simulation import SimulationConfig, TopologySpec, run_simulation
from stratum.simulation.validation_analytics import run_replications


def _child_execute(
    topology_dict: dict,
    config_dict: dict,
    pricing_dict: dict | None,
    result_queue: multiprocessing.Queue,
) -> None:
    try:
        cfg_copy = dict(config_dict)
        replications = int(cfg_copy.pop("replications", 1))
        topology = TopologySpec.model_validate(topology_dict)
        config = SimulationConfig.model_validate(cfg_copy)
        result = run_simulation(topology, config)
        payload = result.model_dump()
        catalog = (
            PricingCatalogSpec.model_validate(pricing_dict)
            if pricing_dict
            else default_pricing_catalog()
        )
        payload["cost_estimate"] = estimate_architecture_cost(topology, result, catalog).model_dump()
        payload["bottlenecks"] = [b.model_dump() for b in detect_bottlenecks(topology, result)]
        if replications > 1:
            rep_cfg = config.model_copy(update={"record_time_series": False, "record_trace": False})
            rep_summary = run_replications(topology, rep_cfg, num_replications=replications)
            payload["replication_summary"] = rep_summary.model_dump()
        result_queue.put({"ok": True, "result": payload})
    except Exception as exc:  # noqa: BLE001
        result_queue.put({"ok": False, "error": {"code": "simulation_error", "message": str(exc)}})


async def execute_claimed_job(
    db: DatabaseManager,
    lease_mgr: WorkerLeaseManager,
    job: dict,
    *,
    heartbeat_interval_s: float = 2.0,
    max_job_seconds: float = 120.0,
) -> str:
    """Execute a claimed job in an isolated child process with heartbeats and fencing."""
    job_id = job["_id"]
    attempt_id = job["currentAttemptId"]
    fencing_token = job["fencingToken"]
    experiment_id = job["experimentId"]
    project_id = job["projectId"]

    exp = await db.experiments.find_one({"_id": experiment_id})
    if exp is None:
        await publish_job_terminal_state(
            db,
            job_id,
            attempt_id,
            fencing_token,
            experiment_id,
            "failed",
            {"code": "experiment_not_found", "message": "Experiment record missing."},
        )
        return "failed"

    snapshot = exp["inputSnapshot"]
    ctx = multiprocessing.get_context("spawn")
    result_queue: multiprocessing.Queue = ctx.Queue(maxsize=1)
    proc = ctx.Process(
        target=_child_execute,
        args=(snapshot["topology"], snapshot["config"], snapshot.get("pricingCatalog"), result_queue),
        daemon=True,
    )
    proc.start()

    elapsed = 0.0
    poll_step = min(0.2, heartbeat_interval_s)
    last_heartbeat = 0.0

    try:
        while proc.is_alive():
            await asyncio.sleep(poll_step)
            elapsed += poll_step
            last_heartbeat += poll_step

            if elapsed >= max_job_seconds:
                proc.terminate()
                proc.join(timeout=2.0)
                if proc.is_alive():
                    proc.kill()
                await publish_job_terminal_state(
                    db,
                    job_id,
                    attempt_id,
                    fencing_token,
                    experiment_id,
                    "failed",
                    {"code": "execution_timeout", "message": "Simulation exceeded time limit."},
                )
                return "failed"

            if last_heartbeat >= heartbeat_interval_s:
                last_heartbeat = 0.0
                lease_ok = await lease_mgr.renew()
                job_status = await heartbeat_job(
                    db, job_id, attempt_id, fencing_token, lease_mgr.lease_ttl_s
                )
                if not lease_ok or job_status is None:
                    proc.terminate()
                    proc.join(timeout=2.0)
                    return "fenced"
                if job_status == "cancellation_requested":
                    proc.terminate()
                    proc.join(timeout=2.0)
                    await publish_job_terminal_state(
                        db,
                        job_id,
                        attempt_id,
                        fencing_token,
                        experiment_id,
                        "cancelled",
                        {"code": "cancelled", "message": "Cancelled during execution."},
                    )
                    return "cancelled"

        proc.join(timeout=1.0)
        if not result_queue.empty():
            outcome = result_queue.get_nowait()
            if outcome.get("ok"):
                published = await publish_job_success(
                    db,
                    job_id,
                    attempt_id,
                    fencing_token,
                    experiment_id,
                    project_id,
                    outcome["result"],
                )
                return "succeeded" if published else "fenced"
            await publish_job_terminal_state(
                db,
                job_id,
                attempt_id,
                fencing_token,
                experiment_id,
                "failed",
                outcome.get("error"),
            )
            return "failed"

        await publish_job_terminal_state(
            db,
            job_id,
            attempt_id,
            fencing_token,
            experiment_id,
            "failed",
            {"code": "worker_crash", "message": f"Child exited with code {proc.exitcode}."},
        )
        return "failed"
    finally:
        if proc.is_alive():
            proc.terminate()
            proc.join(timeout=1.0)


async def run_worker_once(
    db: DatabaseManager,
    worker_id: str | None = None,
    lease_ttl_s: float = DEFAULT_LEASE_TTL_S,
) -> str | None:
    """Acquire global lease, claim one queued job if present, and execute it."""
    wid = worker_id or f"worker-{uuid4().hex[:8]}"
    lease_mgr = WorkerLeaseManager(db, wid, lease_ttl_s=lease_ttl_s)
    token = await lease_mgr.acquire()
    if token is None:
        return None
    try:
        job = await claim_next_job(db, wid, token, lease_ttl_s=lease_ttl_s)
        if job is None:
            return None
        return await execute_claimed_job(db, lease_mgr, job)
    finally:
        await lease_mgr.release()


async def worker_loop(settings: Settings | None = None, poll_interval_s: float = 1.0) -> None:
    db = DatabaseManager(settings or Settings())
    await db.ensure_initialized()
    worker_id = f"worker-{uuid4().hex[:8]}"
    lease_mgr = WorkerLeaseManager(db, worker_id)
    stop_event = asyncio.Event()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop_event.set)

    try:
        while not stop_event.is_set():
            token = await lease_mgr.acquire()
            if token is not None:
                job = await claim_next_job(db, worker_id, token)
                if job is not None:
                    await execute_claimed_job(db, lease_mgr, job)
                    continue
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=poll_interval_s)
            except TimeoutError:
                pass
    finally:
        await lease_mgr.release()
        await db.close()


if __name__ == "__main__":
    asyncio.run(worker_loop())
