import asyncio
import logging
import multiprocessing
import os
import signal
import sys
from uuid import uuid4

from pymongo.errors import PyMongoError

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
    worker_id = f"worker-{uuid4().hex[:8]}"
    lease_mgr = WorkerLeaseManager(db, worker_id)
    stop_event = asyncio.Event()

    loop = asyncio.get_running_loop()
    for sig in (signal.SIGINT, signal.SIGTERM):
        loop.add_signal_handler(sig, stop_event.set)

    db_failures = 0
    try:
        while not stop_event.is_set():
            try:
                await db.ensure_initialized()
                token = await lease_mgr.acquire()
                db_failures = 0
                if token is not None:
                    job = await claim_next_job(db, worker_id, token)
                    if job is not None:
                        await execute_claimed_job(db, lease_mgr, job)
                        continue
            except PyMongoError as exc:
                db_failures += 1
                delay = min(30.0, 1.0 * (2 ** min(db_failures - 1, 5)))
                _LOG.warning(
                    "Worker MongoDB transient failure (%s); retrying in %.1fs",
                    type(exc).__name__,
                    delay,
                )
                try:
                    await asyncio.wait_for(stop_event.wait(), timeout=delay)
                except TimeoutError:
                    pass
                continue
            try:
                await asyncio.wait_for(stop_event.wait(), timeout=poll_interval_s)
            except TimeoutError:
                pass
    finally:
        try:
            await lease_mgr.release()
        except PyMongoError:
            pass
        await db.close()


_LOG = logging.getLogger("stratum.worker")


class EmbeddedWorkerSupervisor:
    """Supervise `python -m stratum.worker` inside the API process with bounded backoff."""

    def __init__(
        self,
        *,
        base_delay_s: float = 1.0,
        max_delay_s: float = 30.0,
        max_restarts: int = 10,
    ) -> None:
        self.base_delay_s = max(0.1, base_delay_s)
        self.max_delay_s = max(self.base_delay_s, max_delay_s)
        self.max_restarts = max(0, max_restarts)
        self._stop_event = asyncio.Event()
        self._task: asyncio.Task[None] | None = None
        self._proc: asyncio.subprocess.Process | None = None
        self.restart_count = 0
        self.permanently_failed = False

    @property
    def is_running(self) -> bool:
        return self._proc is not None and self._proc.returncode is None

    async def start(self) -> None:
        if self._task is not None and not self._task.done():
            return
        self._stop_event.clear()
        self._task = asyncio.create_task(self._run_loop(), name="stratum-embedded-worker")

    async def _run_loop(self) -> None:
        failures = 0
        env = dict(os.environ)
        env.setdefault("OMP_NUM_THREADS", "1")
        env.setdefault("OPENBLAS_NUM_THREADS", "1")
        env.setdefault("MKL_NUM_THREADS", "1")

        while not self._stop_event.is_set():
            self._proc = await asyncio.create_subprocess_exec(
                sys.executable,
                "-m",
                "stratum.worker",
                env=env,
            )
            _LOG.info("Embedded worker started (pid=%s)", self._proc.pid)

            wait_proc = asyncio.create_task(self._proc.wait())
            wait_stop = asyncio.create_task(self._stop_event.wait())
            done, pending = await asyncio.wait(
                {wait_proc, wait_stop}, return_when=asyncio.FIRST_COMPLETED
            )
            for t in pending:
                t.cancel()

            if self._stop_event.is_set():
                await self._terminate_proc()
                break

            rc = wait_proc.result()
            if rc == 0:
                break
            failures += 1
            self.restart_count += 1
            _LOG.warning("Embedded worker exited unexpectedly (code=%s, failures=%s)", rc, failures)
            if failures > self.max_restarts:
                self.permanently_failed = True
                _LOG.error("Embedded worker exceeded max_restarts=%s; stopping supervisor.", self.max_restarts)
                break
            delay = min(self.max_delay_s, self.base_delay_s * (2 ** (failures - 1)))
            try:
                await asyncio.wait_for(self._stop_event.wait(), timeout=delay)
            except TimeoutError:
                pass

    async def _terminate_proc(self) -> None:
        proc = self._proc
        if proc is None or proc.returncode is not None:
            return
        proc.terminate()
        try:
            await asyncio.wait_for(proc.wait(), timeout=5.0)
        except TimeoutError:
            proc.kill()
            await proc.wait()

    async def stop(self) -> None:
        self._stop_event.set()
        await self._terminate_proc()
        if self._task is not None:
            try:
                await asyncio.wait_for(self._task, timeout=6.0)
            except TimeoutError:
                self._task.cancel()


if __name__ == "__main__":
    asyncio.run(worker_loop())
