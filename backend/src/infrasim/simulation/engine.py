import hashlib
import json
from collections import defaultdict

import numpy as np
import simpy

from infrasim.simulation.models import (
    AppServerConfig,
    AsyncMetrics,
    BackgroundWorkerConfig,
    CacheConfig,
    CacheMetrics,
    ComponentMetrics,
    DatabaseConfig,
    EdgeSpec,
    LoadBalancerConfig,
    LoadBalancerMetrics,
    MessageQueueConfig,
    RequestClassSpec,
    SimulationConfig,
    SimulationResult,
    TimeSeriesBucket,
    TopologySpec,
    TrafficSourceConfig,
)
from infrasim.simulation.validation import validate_topology

ENGINE_VERSION = "0.2.0"


class _ResourceStats:
    def __init__(self, node_id: str, node_type: str, capacity: int):
        self.node_id = node_id
        self.node_type = node_type
        self.capacity = capacity
        self.arrivals = 0
        self.completed = 0
        self.rejected = 0
        self.busy_time_s = 0.0
        self.local_service_time_s = 0.0
        self.queue_waits: list[float] = []
        self.max_queue_length = 0
        self._active_starts: dict[int, float] = {}

    def start_busy(self, entity_id: int, now: float, warmup_s: float) -> None:
        self._active_starts[entity_id] = max(now, warmup_s)

    def end_busy(self, entity_id: int, now: float, warmup_s: float) -> None:
        start = self._active_starts.pop(entity_id, None)
        if start is not None and now > warmup_s:
            self.busy_time_s += max(0.0, now - max(start, warmup_s))

    def finalize_busy(self, horizon: float, warmup_s: float) -> None:
        for start in list(self._active_starts.values()):
            if horizon > warmup_s:
                self.busy_time_s += max(0.0, horizon - max(start, warmup_s))
        self._active_starts.clear()

    def to_metrics(self, window_s: float) -> ComponentMetrics:
        denom = max(1e-9, self.capacity * window_s)
        utilization = min(1.0, self.busy_time_s / denom)
        local_util = min(1.0, self.local_service_time_s / denom)
        mean_wait = float(np.mean(self.queue_waits)) if self.queue_waits else 0.0
        return ComponentMetrics(
            node_id=self.node_id,
            node_type=self.node_type,
            arrivals=self.arrivals,
            completed=self.completed,
            rejected=self.rejected,
            utilization=utilization,
            local_service_utilization=local_util,
            mean_queue_wait_s=mean_wait,
            max_queue_length=self.max_queue_length,
        )


def _compute_input_hash(topology: TopologySpec, config: SimulationConfig) -> str:
    payload = json.dumps(
        {"topology": topology.model_dump(), "config": config.model_dump()},
        sort_keys=True,
    ).encode("utf-8")
    return hashlib.sha256(payload).hexdigest()


def _sched_timeout(env: simpy.Environment, delay: float, prio: int) -> simpy.Event:
    ev = env.event()
    ev._ok = True
    ev._value = None
    env.schedule(ev, priority=prio, delay=delay)
    return ev


def _sample_service_time(
    base_s: float, dist: str, rng: np.random.Generator, multiplier: float = 1.0
) -> float:
    mean_s = base_s * multiplier
    if mean_s <= 0:
        return 0.0
    if dist == "exponential":
        return float(rng.exponential(mean_s))
    return mean_s


def run_simulation(topology: TopologySpec, config: SimulationConfig) -> SimulationResult:
    validate_topology(topology, config)

    # Independent deterministic random streams from SeedSequence
    ss = np.random.SeedSequence(config.seed)
    child_seeds = ss.spawn(5)
    arrivals_rng = np.random.default_rng(child_seeds[0])
    service_rng = np.random.default_rng(child_seeds[1])
    routing_rng = np.random.default_rng(child_seeds[2])
    cache_rng = np.random.default_rng(child_seeds[3])
    class_rng = np.random.default_rng(child_seeds[4])

    nodes_by_id = {n.id: n for n in topology.nodes}
    outgoing: dict[str, list[EdgeSpec]] = defaultdict(list)
    for edge in topology.edges:
        outgoing[edge.source].append(edge)
    for nid in outgoing:
        outgoing[nid].sort(key=lambda e: e.target)

    src = next(n for n in topology.nodes if isinstance(n, TrafficSourceConfig))

    warmup_s = config.warmup_s
    measurement_s = config.duration_s
    arrival_horizon = warmup_s + measurement_s
    final_boundary = arrival_horizon + config.drain_s
    obs_window_s = measurement_s + config.drain_s

    env = simpy.Environment()

    # Create SimPy resources and stats for all resource-bearing nodes
    resources: dict[str, simpy.Resource] = {}
    stats: dict[str, _ResourceStats] = {}
    outstanding_by_app: dict[str, int] = {}

    lb_rr_idx: dict[str, int] = {}
    lb_routed: dict[str, dict[str, int]] = {}
    lb_failures: dict[str, int] = {}

    cache_counts: dict[str, dict[str, int]] = {}

    # MessageQueue state: reserved + committed count <= queue_capacity
    mq_stores: dict[str, simpy.Store] = {}
    mq_reserved: dict[str, int] = {}
    mq_capacities: dict[str, int] = {}

    for node in topology.nodes:
        if isinstance(node, AppServerConfig):
            cap = node.effective_capacity
            resources[node.id] = simpy.Resource(env, capacity=cap)
            stats[node.id] = _ResourceStats(node.id, node.type, cap)
            outstanding_by_app[node.id] = 0
        elif isinstance(node, DatabaseConfig):
            resources[node.id] = simpy.Resource(env, capacity=node.capacity)
            stats[node.id] = _ResourceStats(node.id, node.type, node.capacity)
        elif isinstance(node, CacheConfig):
            resources[node.id] = simpy.Resource(env, capacity=node.capacity)
            stats[node.id] = _ResourceStats(node.id, node.type, node.capacity)
            cache_counts[node.id] = {"lookups": 0, "hits": 0, "misses": 0, "rejections": 0}
        elif isinstance(node, LoadBalancerConfig):
            resources[node.id] = simpy.Resource(env, capacity=node.capacity)
            stats[node.id] = _ResourceStats(node.id, node.type, node.capacity)
            lb_rr_idx[node.id] = 0
            lb_routed[node.id] = {e.target: 0 for e in outgoing[node.id]}
            lb_failures[node.id] = 0
        elif isinstance(node, MessageQueueConfig):
            mq_stores[node.id] = simpy.Store(env, capacity=node.queue_capacity)
            mq_reserved[node.id] = 0
            mq_capacities[node.id] = node.queue_capacity
            stats[node.id] = _ResourceStats(node.id, node.type, 1)
        elif isinstance(node, BackgroundWorkerConfig):
            resources[node.id] = simpy.Resource(env, capacity=node.capacity)
            stats[node.id] = _ResourceStats(node.id, node.type, node.capacity)

    outcomes = {
        "generated": 0,
        "successful": 0,
        "rejected": 0,
        "failed": 0,
        "timed_out": 0,
    }
    in_flight: set[int] = set()
    latencies: list[float] = []

    async_counts = {
        "submission_attempts": 0,
        "accepted_jobs": 0,
        "rejected_submissions": 0,
        "cancelled_before_commit": 0,
        "completed_jobs": 0,
        "failed_jobs": 0,
        "timed_out_jobs": 0,
    }
    async_in_flight: set[int] = set()
    async_latencies: list[float] = []
    job_seq = 0
    limit_exceeded: str | None = None

    buckets: dict[int, dict[str, int]] = defaultdict(
        lambda: {
            "arrivals": 0,
            "completions": 0,
            "rejections": 0,
            "timeouts": 0,
            "async_accepted": 0,
            "async_completed": 0,
        }
    )

    def record_bucket(t: float, field: str) -> None:
        if not config.record_time_series or t < warmup_s or t > final_boundary:
            return
        idx = int((t - warmup_s) // config.bucket_s)
        buckets[idx][field] += 1

    def check_deadline(deadline: float | None):
        if deadline is None:
            return False, None
        rem = deadline - env.now
        if rem <= 1e-12:
            return True, 0.0
        return False, rem

    def wait_with_deadline(duration: float, deadline: float | None, is_measured: bool):
        if duration <= 0:
            return True
        if deadline is None:
            yield _sched_timeout(env, duration, 1)
            return True
        rem = deadline - env.now
        if rem <= 1e-12:
            return False
        if rem < duration:
            yield _sched_timeout(env, rem, 0)
            return False
        yield _sched_timeout(env, duration, 1)
        return True

    def acquire_with_deadline(res: simpy.Resource, deadline: float | None):
        if deadline is not None:
            rem = deadline - env.now
            if rem <= 1e-12:
                return None, False
        req = res.request()
        if deadline is None:
            yield req
            return req, True
        res_ev = yield req | _sched_timeout(env, rem, 0)
        if req not in res_ev:
            if req.triggered:
                res.release(req)
            else:
                req.cancel()
            return None, False
        return req, True

    def call_database(
        db_node: DatabaseConfig,
        edge_latency_s: float,
        entity_id: int,
        deadline: float | None,
        is_measured: bool,
        multiplier: float = 1.0,
    ):
        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                return "timed_out"

        db_res = resources[db_node.id]
        db_stat = stats[db_node.id]
        db_arr = env.now
        if is_measured:
            db_stat.arrivals += 1

        if db_res.count >= db_res.capacity and len(db_res.queue) >= db_node.queue_capacity:
            if is_measured:
                db_stat.rejected += 1
            return "rejected"

        if is_measured:
            db_stat.max_queue_length = max(db_stat.max_queue_length, len(db_res.queue))

        db_req, acquired = yield from acquire_with_deadline(db_res, deadline)
        if not acquired:
            return "timed_out"

        try:
            if is_measured:
                db_stat.queue_waits.append(env.now - db_arr)
                db_stat.start_busy(entity_id, env.now, warmup_s)
            svc = _sample_service_time(db_node.service_time_s, db_node.distribution, service_rng, multiplier)
            ok = yield from wait_with_deadline(svc, deadline, is_measured)
            if not ok:
                return "timed_out"
            if is_measured:
                db_stat.local_service_time_s += svc
                db_stat.completed += 1
        finally:
            if is_measured:
                db_stat.end_busy(entity_id, env.now, warmup_s)
            db_res.release(db_req)

        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                return "timed_out"
        return "ok"

    def call_cache(
        cache_node: CacheConfig,
        edge_latency_s: float,
        entity_id: int,
        deadline: float | None,
        is_measured: bool,
        multiplier: float = 1.0,
    ):
        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                return "timed_out"

        c_res = resources[cache_node.id]
        c_stat = stats[cache_node.id]
        c_cnt = cache_counts[cache_node.id]
        c_arr = env.now
        if is_measured:
            c_stat.arrivals += 1
            c_cnt["lookups"] += 1

        if c_res.count >= c_res.capacity and len(c_res.queue) >= cache_node.queue_capacity:
            if is_measured:
                c_stat.rejected += 1
                c_cnt["rejections"] += 1
            return "rejected"

        if is_measured:
            c_stat.max_queue_length = max(c_stat.max_queue_length, len(c_res.queue))

        c_req, acquired = yield from acquire_with_deadline(c_res, deadline)
        if not acquired:
            return "timed_out"

        is_hit = False
        try:
            if is_measured:
                c_stat.queue_waits.append(env.now - c_arr)
                c_stat.start_busy(entity_id, env.now, warmup_s)
            ok = yield from wait_with_deadline(cache_node.lookup_time_s, deadline, is_measured)
            if not ok:
                return "timed_out"
            if is_measured:
                c_stat.local_service_time_s += cache_node.lookup_time_s
            is_hit = bool(cache_rng.random() < cache_node.hit_probability)
            if is_measured:
                if is_hit:
                    c_cnt["hits"] += 1
                else:
                    c_cnt["misses"] += 1
            if is_hit and is_measured:
                c_stat.completed += 1
        finally:
            if is_measured:
                c_stat.end_busy(entity_id, env.now, warmup_s)
            c_res.release(c_req)

        if not is_hit:
            db_edges = outgoing[cache_node.id]
            if db_edges:
                db_edge = db_edges[0]
                db_node = nodes_by_id[db_edge.target]
                assert isinstance(db_node, DatabaseConfig)
                db_outcome = yield from call_database(
                    db_node, db_edge.latency_s, entity_id, deadline, is_measured, multiplier
                )
                if db_outcome != "ok":
                    return db_outcome
            if is_measured:
                c_stat.completed += 1

        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                return "timed_out"
        return "ok"

    def submit_to_queue(
        mq_node: MessageQueueConfig,
        edge_latency_s: float,
        parent_req_id: int,
        deadline: float | None,
        is_measured: bool,
    ):
        nonlocal job_seq
        if is_measured:
            async_counts["submission_attempts"] += 1
            stats[mq_node.id].arrivals += 1

        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                if is_measured:
                    async_counts["cancelled_before_commit"] += 1
                return "timed_out"

        store = mq_stores[mq_node.id]
        if len(store.items) + mq_reserved[mq_node.id] >= mq_capacities[mq_node.id]:
            if is_measured:
                async_counts["rejected_submissions"] += 1
                stats[mq_node.id].rejected += 1
            return "rejected"

        # Reserve capacity before enqueue delay
        mq_reserved[mq_node.id] += 1
        committed = False
        try:
            if mq_node.enqueue_delay_s > 0:
                ok = yield from wait_with_deadline(mq_node.enqueue_delay_s, deadline, is_measured)
                if not ok:
                    if is_measured:
                        async_counts["cancelled_before_commit"] += 1
                    return "timed_out"

            job_seq += 1
            job_id = job_seq
            job_item = {
                "job_id": job_id,
                "parent_req_id": parent_req_id,
                "enqueued_at": env.now,
                "is_measured": is_measured,
            }
            yield store.put(job_item)
            committed = True
            if is_measured:
                async_counts["accepted_jobs"] += 1
                async_in_flight.add(job_id)
                stats[mq_node.id].completed += 1
                record_bucket(env.now, "async_accepted")
        finally:
            mq_reserved[mq_node.id] -= 1
            if not committed:
                pass
        return "ok"

    def worker_loop_for_queue(mq_node: MessageQueueConfig, wrk_node: BackgroundWorkerConfig, edge: EdgeSpec):
        store = mq_stores[mq_node.id]
        wrk_res = resources[wrk_node.id]
        wrk_stat = stats[wrk_node.id]

        def process_job_with_slot(job_item: dict, w_req):
            jid = job_item["job_id"]
            is_measured = job_item["is_measured"]
            j_deadline = (
                env.now + wrk_node.job_timeout_s if wrk_node.job_timeout_s is not None else None
            )
            if is_measured:
                wrk_stat.arrivals += 1
                wrk_stat.queue_waits.append(env.now - job_item["enqueued_at"])
                wrk_stat.start_busy(jid, env.now, warmup_s)
            try:
                if edge.latency_s > 0:
                    ok = yield from wait_with_deadline(edge.latency_s, j_deadline, is_measured)
                    if not ok:
                        if is_measured:
                            async_counts["timed_out_jobs"] += 1
                            async_in_flight.discard(jid)
                        return

                svc = _sample_service_time(
                    wrk_node.service_time_s, wrk_node.distribution, service_rng
                )
                ok = yield from wait_with_deadline(svc, j_deadline, is_measured)
                if not ok:
                    if is_measured:
                        async_counts["timed_out_jobs"] += 1
                        async_in_flight.discard(jid)
                    return
                if is_measured:
                    wrk_stat.local_service_time_s += svc

                db_edges = outgoing[wrk_node.id]
                if db_edges:
                    db_edge = db_edges[0]
                    db_node = nodes_by_id[db_edge.target]
                    assert isinstance(db_node, DatabaseConfig)
                    db_out = yield from call_database(
                        db_node, db_edge.latency_s, jid, j_deadline, is_measured
                    )
                    if db_out == "timed_out":
                        if is_measured:
                            async_counts["timed_out_jobs"] += 1
                            async_in_flight.discard(jid)
                        return
                    if db_out != "ok":
                        if is_measured:
                            async_counts["failed_jobs"] += 1
                            async_in_flight.discard(jid)
                        return

                if is_measured:
                    wrk_stat.completed += 1
                    async_counts["completed_jobs"] += 1
                    async_latencies.append(env.now - job_item["enqueued_at"])
                    async_in_flight.discard(jid)
                    record_bucket(env.now, "async_completed")
            finally:
                if is_measured:
                    wrk_stat.end_busy(jid, env.now, warmup_s)
                wrk_res.release(w_req)

        while True:
            w_req = wrk_res.request()
            yield w_req
            job_item = yield store.get()
            env.process(process_job_with_slot(job_item, w_req))

    # Start background worker consumers for each message queue
    for node in topology.nodes:
        if isinstance(node, MessageQueueConfig):
            w_edge = outgoing[node.id][0]
            w_node = nodes_by_id[w_edge.target]
            assert isinstance(w_node, BackgroundWorkerConfig)
            env.process(worker_loop_for_queue(node, w_node, w_edge))

    def select_lb_target(lb_node: LoadBalancerConfig) -> EdgeSpec | None:
        edges_out = outgoing[lb_node.id]
        if not edges_out:
            return None
        if lb_node.strategy == "round_robin":
            idx = lb_rr_idx[lb_node.id] % len(edges_out)
            lb_rr_idx[lb_node.id] += 1
            return edges_out[idx]
        if lb_node.strategy == "weighted_random":
            weights = np.array([lb_node.weights.get(e.target, 1.0) for e in edges_out], dtype=float)
            probs = weights / weights.sum()
            chosen_idx = int(routing_rng.choice(len(edges_out), p=probs))
            return edges_out[chosen_idx]
        # least_outstanding with deterministic target-id tie-break
        best = min(edges_out, key=lambda e: (outstanding_by_app[e.target], e.target))
        return best

    def handle_app_server(
        app_node: AppServerConfig,
        edge_latency_s: float,
        req_id: int,
        req_class: RequestClassSpec | None,
        deadline: float | None,
        is_measured: bool,
    ):
        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                return "timed_out"

        app_res = resources[app_node.id]
        app_stat = stats[app_node.id]
        app_arr = env.now
        if is_measured:
            app_stat.arrivals += 1

        if app_res.count >= app_res.capacity and len(app_res.queue) >= app_node.queue_capacity:
            if is_measured:
                app_stat.rejected += 1
            return "rejected"

        if is_measured:
            app_stat.max_queue_length = max(app_stat.max_queue_length, len(app_res.queue))

        app_req, acquired = yield from acquire_with_deadline(app_res, deadline)
        if not acquired:
            return "timed_out"

        try:
            if is_measured:
                app_stat.queue_waits.append(env.now - app_arr)
                app_stat.start_busy(req_id, env.now, warmup_s)

            mult = req_class.service_multiplier if req_class else 1.0
            svc = _sample_service_time(app_node.service_time_s, app_node.distribution, service_rng, mult)
            ok = yield from wait_with_deadline(svc, deadline, is_measured)
            if not ok:
                return "timed_out"
            if is_measured:
                app_stat.local_service_time_s += svc

            # Synchronous dependency (Cache or Database)
            sync_edges = [e for e in outgoing[app_node.id] if e.kind == "sync"]
            use_sync = req_class.uses_sync_dep if req_class else True
            if sync_edges and use_sync:
                dep_edge = sync_edges[0]
                dep_node = nodes_by_id[dep_edge.target]
                if isinstance(dep_node, CacheConfig):
                    dep_out = yield from call_cache(
                        dep_node, dep_edge.latency_s, req_id, deadline, is_measured, mult
                    )
                elif isinstance(dep_node, DatabaseConfig):
                    dep_out = yield from call_database(
                        dep_node, dep_edge.latency_s, req_id, deadline, is_measured, mult
                    )
                else:
                    dep_out = "ok"
                if dep_out != "ok":
                    return dep_out

            # Asynchronous job submission (MessageQueue)
            async_edges = [e for e in outgoing[app_node.id] if e.kind == "async"]
            trigger_async = req_class.triggers_async if req_class else True
            if async_edges and trigger_async:
                mq_edge = async_edges[0]
                mq_node = nodes_by_id[mq_edge.target]
                assert isinstance(mq_node, MessageQueueConfig)
                mq_out = yield from submit_to_queue(
                    mq_node, mq_edge.latency_s, req_id, deadline, is_measured
                )
                if mq_out != "ok":
                    return mq_out

            if is_measured:
                app_stat.completed += 1
        finally:
            if is_measured:
                app_stat.end_busy(req_id, env.now, warmup_s)
            app_res.release(app_req)

        if edge_latency_s > 0:
            ok = yield from wait_with_deadline(edge_latency_s, deadline, is_measured)
            if not ok:
                return "timed_out"
        return "ok"

    def handle_request(req_id: int, arrival_time: float, req_class: RequestClassSpec | None):
        is_measured = warmup_s <= arrival_time < arrival_horizon
        if is_measured:
            in_flight.add(req_id)
            record_bucket(arrival_time, "arrivals")

        deadline = (
            arrival_time + topology.request_timeout_s
            if topology.request_timeout_s is not None
            else None
        )

        first_edge = outgoing[src.id][0]
        first_node = nodes_by_id[first_edge.target]
        terminal = "ok"

        if isinstance(first_node, LoadBalancerConfig):
            if first_edge.latency_s > 0:
                ok = yield from wait_with_deadline(first_edge.latency_s, deadline, is_measured)
                if not ok:
                    terminal = "timed_out"

            if terminal == "ok":
                lb_res = resources[first_node.id]
                lb_stat = stats[first_node.id]
                if is_measured:
                    lb_stat.arrivals += 1
                lb_req, acquired = yield from acquire_with_deadline(lb_res, deadline)
                if not acquired:
                    terminal = "timed_out"
                else:
                    target_edge: EdgeSpec | None = None
                    try:
                        if is_measured:
                            lb_stat.start_busy(req_id, env.now, warmup_s)
                        target_edge = select_lb_target(first_node)
                        if target_edge is None:
                            if is_measured:
                                lb_failures[first_node.id] += 1
                            terminal = "failed"
                        else:
                            if is_measured:
                                lb_routed[first_node.id][target_edge.target] += 1
                            target_app = nodes_by_id[target_edge.target]
                            assert isinstance(target_app, AppServerConfig)
                            outstanding_by_app[target_app.id] += 1
                            try:
                                terminal = yield from handle_app_server(
                                    target_app,
                                    target_edge.latency_s,
                                    req_id,
                                    req_class,
                                    deadline,
                                    is_measured,
                                )
                            finally:
                                outstanding_by_app[target_app.id] -= 1
                            if terminal == "ok" and is_measured:
                                lb_stat.completed += 1
                    finally:
                        if is_measured:
                            lb_stat.end_busy(req_id, env.now, warmup_s)
                        lb_res.release(lb_req)

            if terminal == "ok" and first_edge.latency_s > 0:
                ok = yield from wait_with_deadline(first_edge.latency_s, deadline, is_measured)
                if not ok:
                    terminal = "timed_out"
        elif isinstance(first_node, AppServerConfig):
            outstanding_by_app[first_node.id] += 1
            try:
                terminal = yield from handle_app_server(
                    first_node, first_edge.latency_s, req_id, req_class, deadline, is_measured
                )
            finally:
                outstanding_by_app[first_node.id] -= 1

        if is_measured:
            in_flight.discard(req_id)
            if terminal == "ok":
                outcomes["successful"] += 1
                latencies.append(env.now - arrival_time)
                record_bucket(env.now, "completions")
            elif terminal == "rejected":
                outcomes["rejected"] += 1
                record_bucket(env.now, "rejections")
            elif terminal == "timed_out":
                outcomes["timed_out"] += 1
                record_bucket(env.now, "timeouts")
            else:
                outcomes["failed"] += 1

    def pick_request_class() -> RequestClassSpec | None:
        if not src.request_classes:
            return None
        weights = np.array([rc.weight for rc in src.request_classes], dtype=float)
        probs = weights / weights.sum()
        idx = int(class_rng.choice(len(src.request_classes), p=probs))
        return src.request_classes[idx]

    def current_rate(t: float) -> float:
        if src.distribution == "piecewise":
            for seg in src.piecewise_rates:
                if seg.start_s <= t < seg.end_s:
                    return seg.rate_rps
            return 0.0
        return src.rate_rps

    def traffic_generator():
        nonlocal limit_exceeded
        req_id = 0
        if src.distribution == "constant":
            if src.rate_rps <= 0:
                return
            inter_arrival = 1.0 / src.rate_rps
            while env.now < arrival_horizon - 1e-12:
                if outcomes["generated"] >= config.max_requests:
                    limit_exceeded = "max_requests"
                    return
                req_id += 1
                if warmup_s <= env.now < arrival_horizon:
                    outcomes["generated"] += 1
                env.process(handle_request(req_id, env.now, pick_request_class()))
                yield _sched_timeout(env, inter_arrival, 2)
        else:
            # Poisson / Piecewise inhomogeneous Poisson
            while env.now < arrival_horizon - 1e-12:
                rate = current_rate(env.now)
                if rate <= 0:
                    # Advance to next segment start if piecewise
                    next_starts = [
                        s.start_s for s in src.piecewise_rates if s.start_s > env.now + 1e-12
                    ]
                    if not next_starts:
                        return
                    yield _sched_timeout(env, min(next_starts) - env.now, 2)
                    continue
                inter_arrival = float(arrivals_rng.exponential(1.0 / rate))
                yield _sched_timeout(env, inter_arrival, 2)
                if env.now >= arrival_horizon - 1e-12:
                    return
                if outcomes["generated"] >= config.max_requests:
                    limit_exceeded = "max_requests"
                    return
                req_id += 1
                if warmup_s <= env.now < arrival_horizon:
                    outcomes["generated"] += 1
                env.process(handle_request(req_id, env.now, pick_request_class()))

    env.process(traffic_generator())
    env.run(until=final_boundary)

    for st in stats.values():
        st.finalize_busy(final_boundary, warmup_s)

    unfinished = len(in_flight)
    mean_lat = float(np.mean(latencies)) if latencies else None
    p50_lat = float(np.percentile(latencies, 50)) if latencies else None
    p95_lat = float(np.percentile(latencies, 95)) if latencies else None
    p99_lat = float(np.percentile(latencies, 99)) if latencies else None
    gen = outcomes["generated"]
    success_rate = (outcomes["successful"] / gen) if gen > 0 else None

    queue_backlog = sum(len(s.items) for s in mq_stores.values())
    mean_async_lat = float(np.mean(async_latencies)) if async_latencies else None

    return SimulationResult(
        engine_version=ENGINE_VERSION,
        seed=config.seed,
        duration_s=config.duration_s,
        warmup_s=config.warmup_s,
        drain_s=config.drain_s,
        input_hash=_compute_input_hash(topology, config),
        limit_exceeded=limit_exceeded,
        generated=gen,
        successful=outcomes["successful"],
        rejected=outcomes["rejected"],
        failed=outcomes["failed"],
        timed_out=outcomes["timed_out"],
        unfinished=unfinished,
        mean_latency_s=mean_lat,
        p50_latency_s=p50_lat,
        p95_latency_s=p95_lat,
        p99_latency_s=p99_lat,
        throughput_rps=outcomes["successful"] / obs_window_s,
        success_rate=success_rate,
        components={nid: st.to_metrics(obs_window_s) for nid, st in stats.items()},
        load_balancer_metrics={
            nid: LoadBalancerMetrics(
                node_id=nid,
                routed_per_target=lb_routed[nid],
                routing_failures=lb_failures[nid],
            )
            for nid in lb_routed
        },
        cache_metrics={
            nid: CacheMetrics(
                node_id=nid,
                lookups=c["lookups"],
                hits=c["hits"],
                misses=c["misses"],
                observed_hit_ratio=(c["hits"] / c["lookups"]) if c["lookups"] > 0 else None,
                rejections=c["rejections"],
            )
            for nid, c in cache_counts.items()
        },
        async_metrics=AsyncMetrics(
            submission_attempts=async_counts["submission_attempts"],
            accepted_jobs=async_counts["accepted_jobs"],
            rejected_submissions=async_counts["rejected_submissions"],
            cancelled_before_commit=async_counts["cancelled_before_commit"],
            completed_jobs=async_counts["completed_jobs"],
            failed_jobs=async_counts["failed_jobs"],
            timed_out_jobs=async_counts["timed_out_jobs"],
            unfinished_jobs=len(async_in_flight),
            queue_backlog=queue_backlog,
            mean_processing_latency_s=mean_async_lat,
        ),
        time_series=[
            TimeSeriesBucket(
                bucket_start_s=warmup_s + idx * config.bucket_s,
                **vals,
            )
            for idx, vals in sorted(buckets.items())
        ],
    )
