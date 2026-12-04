from collections import defaultdict

from stratum.simulation.models import (
    AppServerConfig,
    LoadBalancerConfig,
    SimulationConfig,
    TopologySpec,
    TrafficSourceConfig,
)


class SimulationValidationError(ValueError):
    """Raised when a topology or simulation configuration is invalid."""


ALLOWED_EDGES: dict[tuple[str, str], set[str]] = {
    ("traffic_source", "load_balancer"): {"sync"},
    ("traffic_source", "app_server"): {"sync"},
    ("load_balancer", "app_server"): {"sync"},
    ("app_server", "cache"): {"sync"},
    ("app_server", "database"): {"sync"},
    ("app_server", "message_queue"): {"async"},
    ("cache", "database"): {"sync"},
    ("message_queue", "background_worker"): {"async"},
    ("background_worker", "database"): {"sync"},
}


def validate_topology(topology: TopologySpec, config: SimulationConfig) -> None:
    if config.duration_s <= 0:
        raise SimulationValidationError("Simulation duration must be positive.")

    node_ids = [node.id for node in topology.nodes]
    if len(node_ids) != len(set(node_ids)):
        raise SimulationValidationError("Duplicate node IDs are not allowed.")

    edge_ids = [edge.id for edge in topology.edges]
    if len(edge_ids) != len(set(edge_ids)):
        raise SimulationValidationError("Duplicate edge IDs are not allowed.")

    nodes_by_id = {node.id: node for node in topology.nodes}
    sources = [n for n in topology.nodes if isinstance(n, TrafficSourceConfig)]
    if len(sources) != 1:
        raise SimulationValidationError("Executable topology requires exactly 1 traffic_source.")

    src = sources[0]
    if src.distribution in ("constant", "poisson") and src.rate_rps < 0:
        raise SimulationValidationError("Traffic source rate_rps must be >= 0.")
    if src.distribution == "piecewise":
        if not src.piecewise_rates:
            raise SimulationValidationError("Piecewise traffic requires at least one segment.")
        for seg in src.piecewise_rates:
            if seg.end_s <= seg.start_s:
                raise SimulationValidationError("Piecewise segment end_s must exceed start_s.")

    outgoing: dict[str, list] = defaultdict(list)
    incoming: dict[str, list] = defaultdict(list)
    for edge in topology.edges:
        if edge.source not in nodes_by_id or edge.target not in nodes_by_id:
            raise SimulationValidationError(f"Edge {edge.id} references unknown node.")
        src_node = nodes_by_id[edge.source]
        tgt_node = nodes_by_id[edge.target]
        allowed_kinds = ALLOWED_EDGES.get((src_node.type, tgt_node.type))
        if not allowed_kinds:
            raise SimulationValidationError(
                f"Unsupported connection: {src_node.type} -> {tgt_node.type}."
            )
        if edge.kind not in allowed_kinds:
            raise SimulationValidationError(
                f"Edge {edge.id} ({src_node.type} -> {tgt_node.type}) must have kind in {allowed_kinds}."
            )
        outgoing[edge.source].append(edge)
        incoming[edge.target].append(edge)

    # Check reachability & cycles via DFS
    visited: set[str] = set()
    in_stack: set[str] = set()

    def dfs(nid: str) -> None:
        visited.add(nid)
        in_stack.add(nid)
        for e in outgoing[nid]:
            if e.target in in_stack:
                raise SimulationValidationError("Topology contains a cycle.")
            if e.target not in visited:
                dfs(e.target)
        in_stack.remove(nid)

    dfs(src.id)
    if len(visited) != len(topology.nodes):
        raise SimulationValidationError("All nodes must be reachable from traffic_source.")

    # Cardinality & routing constraints
    if len(outgoing[src.id]) != 1:
        raise SimulationValidationError("Traffic source must have exactly 1 outgoing edge.")

    for node in topology.nodes:
        out_edges = outgoing[node.id]
        if isinstance(node, AppServerConfig):
            if node.effective_capacity < 1:
                raise SimulationValidationError(
                    f"AppServer {node.id} effective memory capacity is < 1."
                )
            sync_outs = [e for e in out_edges if e.kind == "sync"]
            async_outs = [e for e in out_edges if e.kind == "async"]
            if len(sync_outs) > 1:
                raise SimulationValidationError(
                    f"AppServer {node.id} supports at most 1 synchronous dependency edge."
                )
            if len(async_outs) > 1:
                raise SimulationValidationError(
                    f"AppServer {node.id} supports at most 1 asynchronous message queue edge."
                )
        elif isinstance(node, LoadBalancerConfig):
            if len(out_edges) == 0:
                raise SimulationValidationError(
                    f"LoadBalancer {node.id} must connect to at least one app_server."
                )
            if node.strategy == "weighted_random":
                target_ids = [e.target for e in out_edges]
                weights = [node.weights.get(tid, 1.0) for tid in target_ids]
                if any(w < 0 for w in weights) or sum(weights) <= 0:
                    raise SimulationValidationError(
                        f"LoadBalancer {node.id} weights must be non-negative with positive total."
                    )
        elif node.type == "cache" and len(out_edges) > 1:
            raise SimulationValidationError(f"Cache {node.id} supports at most 1 database edge.")
        elif node.type == "message_queue" and len(out_edges) != 1:
            raise SimulationValidationError(
                f"MessageQueue {node.id} must connect to exactly 1 background_worker."
            )
        elif node.type == "background_worker" and len(out_edges) > 1:
            raise SimulationValidationError(
                f"BackgroundWorker {node.id} supports at most 1 database edge."
            )

    edge_ids_set = {e.id for e in topology.edges}
    for fe in config.failure_events:
        if fe.kind == "component_outage":
            if fe.target_id not in nodes_by_id:
                raise SimulationValidationError(
                    f"Failure event {fe.id} references unknown node {fe.target_id}."
                )
            if nodes_by_id[fe.target_id].type == "traffic_source":
                raise SimulationValidationError(
                    "Component outage cannot target traffic_source."
                )
        elif fe.kind == "network_degradation":
            if fe.target_id not in edge_ids_set:
                raise SimulationValidationError(
                    f"Failure event {fe.id} references unknown edge {fe.target_id}."
                )
