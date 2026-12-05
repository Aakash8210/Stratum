export interface FieldHelpSpec {
  key: string;
  label: string;
  units: string;
  validRange: string;
  meaning: string;
  example: string;
  whenIncreased: string;
  whenDecreased: string;
  tradeOffs: string;
}

export interface ComponentHelpSpec {
  type:
    | "traffic_source"
    | "load_balancer"
    | "app_server"
    | "database"
    | "cache"
    | "message_queue"
    | "background_worker";
  title: string;
  summary: string;
  allowedTargets: string[];
  fields: Record<string, FieldHelpSpec>;
}

export interface MetricHelpSpec {
  key: string;
  label: string;
  summary: string;
  details: string;
}

export const COMPONENT_HELP: Record<ComponentHelpSpec["type"], ComponentHelpSpec> = {
  traffic_source: {
    type: "traffic_source",
    title: "Traffic Source",
    summary: "Generates incoming workload requests into your topology over the simulation horizon.",
    allowedTargets: ["load_balancer", "app_server"],
    fields: {
      rate_rps: {
        key: "rate_rps",
        label: "Arrival Rate",
        units: "requests / second (req/s)",
        validRange: ">= 0 (must be > 0 for active traffic)",
        meaning: "Average rate of new requests entering the system.",
        example: "22 req/s generates ~440 requests over a 20s simulation.",
        whenIncreased: "Higher load hits concurrency limits faster and exposes queueing bottlenecks.",
        whenDecreased: "Lower load reduces queue pressure and tail latency.",
        tradeOffs: "Load testing at realistic peak RPS validates headroom before deployment.",
      },
      distribution: {
        key: "distribution",
        label: "Arrival Distribution",
        units: "constant | poisson | piecewise",
        validRange: "constant, poisson, or piecewise",
        meaning: "Controls inter-arrival spacing: constant (even) vs. poisson (random bursts).",
        example: "poisson models realistic irregular user arrivals at the same mean RPS.",
        whenIncreased: "Random (poisson) arrivals create transient micro-bursts even below 100% average utilization.",
        whenDecreased: "constant spacing minimizes variance and underestimates real tail queueing.",
        tradeOffs: "Use poisson for realistic tail latency (P95/P99) and constant for deterministic M/D/c checks.",
      },
    },
  },
  load_balancer: {
    type: "load_balancer",
    title: "Load Balancer",
    summary: "Routes incoming requests across multiple downstream Application Servers.",
    allowedTargets: ["app_server"],
    fields: {
      strategy: {
        key: "strategy",
        label: "Routing Strategy",
        units: "strategy enum",
        validRange: "round_robin, weighted_random, least_outstanding",
        meaning: "Algorithm used to pick which healthy downstream App Server receives each request.",
        example: "least_outstanding sends each new request to the server with the fewest active/queued requests.",
        whenIncreased: "least_outstanding adapts best when servers have uneven service times or capacities.",
        whenDecreased: "round_robin distributes equally by count regardless of per-server queue depth.",
        tradeOffs: "Only healthy targets receive traffic; if all targets are in outage, requests fail.",
      },
      capacity: {
        key: "capacity",
        label: "Ingress Concurrency Capacity",
        units: "slots (integer)",
        validRange: ">= 1",
        meaning: "Maximum concurrent routing slots at the load balancer.",
        example: "100 slots easily handles typical multi-server fan-out.",
        whenIncreased: "Prevents the load balancer itself from becoming an ingress bottleneck.",
        whenDecreased: "Low LB capacity caps total system ingress even if App Servers are idle.",
        tradeOffs: "Keep LB capacity comfortably above expected concurrent in-flight requests.",
      },
    },
  },
  app_server: {
    type: "app_server",
    title: "Application Server",
    summary: "Executes request business logic and calls downstream Cache, Database, or Message Queue.",
    allowedTargets: ["cache", "database", "message_queue"],
    fields: {
      capacity: {
        key: "capacity",
        label: "Concurrency Capacity",
        units: "slots (integer)",
        validRange: ">= 1 (also bounded by usable_memory_mb / memory_per_slot_mb if set)",
        meaning: "Maximum concurrent processing slots, subject to the simulator's resource admission constraints.",
        example: "2 slots with 0.1s (100ms) local service time gives ~20 req/s max local throughput.",
        whenIncreased: "Improves throughput and reduces queueing, but increases modeled cost and can shift bottlenecks downstream to Cache or Database.",
        whenDecreased: "Caps concurrent requests, causing queue buildup and rejections once queue_capacity fills.",
        tradeOffs: "Scaling App Server slots only helps if downstream synchronous dependencies can absorb the extra rate.",
      },
      queue_capacity: {
        key: "queue_capacity",
        label: "Queue Capacity",
        units: "requests (integer)",
        validRange: ">= 0",
        meaning: "Maximum waiting requests buffered when all concurrency slots are busy.",
        example: "queue_capacity: 12 allows up to 12 requests to wait before new arrivals are rejected.",
        whenIncreased: "May reduce immediate burst rejections, but increases waiting time and P95 latency. Does not increase service throughput.",
        whenDecreased: "Causes faster rejections under load (fail-fast) with lower queueing delay for accepted requests.",
        tradeOffs: "Large queues hide saturation behind high latency instead of raising capacity.",
      },
      service_time_s: {
        key: "service_time_s",
        label: "Local Service Time",
        units: "seconds",
        validRange: ">= 0 (e.g. 0.1s = 100ms)",
        meaning: "Local CPU/handler processing time excluding downstream synchronous dependency delays.",
        example: "0.1 seconds equals 100 milliseconds of local work per request.",
        whenIncreased: "Holds slots longer, lowering max throughput (capacity / total_occupancy_time) and raising latency.",
        whenDecreased: "Frees slots faster, raising throughput without adding infrastructure slots.",
        tradeOffs: "Total slot occupancy equals local service time plus downstream synchronous dependency wait/service time.",
      },
      distribution: {
        key: "distribution",
        label: "Service Time Distribution",
        units: "fixed | exponential",
        validRange: "fixed or exponential",
        meaning: "Determines whether local service time is constant (fixed) or variable (exponential).",
        example: "exponential models realistic variance where some requests take longer than the mean.",
        whenIncreased: "exponential variance increases P95/P99 latency even at moderate utilization.",
        whenDecreased: "fixed service times reduce tail amplification.",
        tradeOffs: "Use exponential for realistic tail latency modeling.",
      },
      usable_memory_mb: {
        key: "usable_memory_mb",
        label: "Usable Memory Budget",
        units: "MB (optional integer)",
        validRange: ">= 1 or blank",
        meaning: "Optional memory cap; effective slots = min(capacity, usable_memory_mb // memory_per_slot_mb).",
        example: "512 MB with 128 MB/slot caps effective concurrency at 4 slots even if capacity=8.",
        whenIncreased: "Allows more memory-bound worker slots up to configured capacity.",
        whenDecreased: "Tightens effective concurrency without changing configured slot count.",
        tradeOffs: "Models real RAM-constrained runtimes where slots cannot exceed available memory.",
      },
      memory_per_slot_mb: {
        key: "memory_per_slot_mb",
        label: "Memory per Slot",
        units: "MB (optional integer)",
        validRange: ">= 1 or blank",
        meaning: "Memory footprint per concurrent slot when usable_memory_mb is set.",
        example: "64 MB/slot under a 512 MB budget permits up to 8 concurrent slots.",
        whenIncreased: "Reduces effective concurrency under a fixed memory budget.",
        whenDecreased: "Allows higher concurrency within the same memory budget.",
        tradeOffs: "Both usable_memory_mb and memory_per_slot_mb must be set for memory admission capping to apply.",
      },
    },
  },
  database: {
    type: "database",
    title: "Database",
    summary: "Shared stateful persistence tier serving synchronous reads/writes from App Servers, Caches, or Workers.",
    allowedTargets: [],
    fields: {
      capacity: {
        key: "capacity",
        label: "Concurrency Capacity",
        units: "slots (integer)",
        validRange: ">= 1",
        meaning: "Maximum concurrent database connections/queries executed simultaneously.",
        example: "4 slots at 0.04s (40ms) service time processes up to 100 queries/s.",
        whenIncreased: "Increases DB throughput and relieves downstream blocking on App Servers, at higher modeled cost.",
        whenDecreased: "Bottlenecks all upstream App Servers and Workers sharing this database.",
        tradeOffs: "Because App Servers hold their own slots while waiting on sync DB calls, DB slowdowns cascade upstream.",
      },
      queue_capacity: {
        key: "queue_capacity",
        label: "Queue Capacity",
        units: "requests (integer)",
        validRange: ">= 0",
        meaning: "Maximum queued DB operations waiting for an available DB slot.",
        example: "queue_capacity: 16 buffers short bursts before returning DB rejections.",
        whenIncreased: "Reduces immediate DB rejections during bursts, but increases query wait latency.",
        whenDecreased: "Rejects excess queries earlier, protecting tail latency.",
        tradeOffs: "Does not increase database throughput.",
      },
      service_time_s: {
        key: "service_time_s",
        label: "Local Service Time",
        units: "seconds",
        validRange: ">= 0 (e.g. 0.04s = 40ms)",
        meaning: "Query execution time per database call.",
        example: "0.04 seconds equals 40 milliseconds per query.",
        whenIncreased: "Slows every cache miss and worker write, rapidly saturating upstream slots.",
        whenDecreased: "Simulates query indexing/optimization and improves system-wide latency.",
        tradeOffs: "Reducing DB service time or adding a Cache often yields better cost-efficiency than over-provisioning DB slots.",
      },
      distribution: {
        key: "distribution",
        label: "Service Time Distribution",
        units: "fixed | exponential",
        validRange: "fixed or exponential",
        meaning: "Constant (fixed) vs. variable (exponential) query execution times.",
        example: "exponential captures occasional slow queries in tail latency.",
        whenIncreased: "Higher variance widens P95/P99 latency.",
        whenDecreased: "fixed times give predictable latency.",
        tradeOffs: "Use exponential when modeling mixed read/write query latency.",
      },
    },
  },
  cache: {
    type: "cache",
    title: "Cache",
    summary: "Intercepts synchronous lookups; cache hits return quickly while misses forward to the Database.",
    allowedTargets: ["database"],
    fields: {
      capacity: {
        key: "capacity",
        label: "Concurrency Capacity",
        units: "slots (integer)",
        validRange: ">= 1",
        meaning: "Maximum concurrent cache lookup slots (distinct from hit probability and lookup time).",
        example: "capacity: 50 handles 50 simultaneous lookups.",
        whenIncreased: "Prevents contention on the cache tier itself under high concurrency.",
        whenDecreased: "Forces lookups to queue at the cache before checking hit/miss.",
        tradeOffs: "Increasing cache capacity does NOT automatically increase hit_probability in this discrete-event model.",
      },
      queue_capacity: {
        key: "queue_capacity",
        label: "Queue Capacity",
        units: "requests (integer)",
        validRange: ">= 0",
        meaning: "Maximum cache lookup requests allowed to wait when all cache slots are busy.",
        example: "queue_capacity: 50 buffers bursts before rejecting lookups.",
        whenIncreased: "Absorbs short spikes at the cache tier.",
        whenDecreased: "Rejects excess cache requests sooner.",
        tradeOffs: "Usually caches have high concurrency and small queue wait.",
      },
      hit_probability: {
        key: "hit_probability",
        label: "Cache Hit Probability",
        units: "probability (0.0 – 1.0)",
        validRange: "0.0 to 1.0 (e.g. 0.75 = 75% hit rate)",
        meaning: "Probability that a lookup is served directly by the cache without calling the Database.",
        example: "0.75 means 75% of lookups finish at the cache; 25% miss and query the Database.",
        whenIncreased: "Offloads Database traffic and lowers mean latency.",
        whenDecreased: "Sends more cache misses to the Database, increasing DB utilization.",
        tradeOffs: "Modeled as an independent probability parameter; distinct from cache capacity and lookup_time_s.",
      },
      lookup_time_s: {
        key: "lookup_time_s",
        label: "Lookup Time",
        units: "seconds",
        validRange: ">= 0 (e.g. 0.005s = 5ms)",
        meaning: "Time required to check the cache on both hits and misses.",
        example: "0.004 seconds equals 4 milliseconds per cache lookup.",
        whenIncreased: "Adds latency to every request routed through the cache.",
        whenDecreased: "Speeds up cache hits and reduces overhead on misses.",
        tradeOffs: "Even a small lookup time pays off when hit_probability avoids much slower DB calls.",
      },
    },
  },
  message_queue: {
    type: "message_queue",
    title: "Message Queue",
    summary: "Buffers asynchronous jobs offloaded by Application Servers for Background Workers.",
    allowedTargets: ["background_worker"],
    fields: {
      queue_capacity: {
        key: "queue_capacity",
        label: "Queue Capacity",
        units: "jobs (integer)",
        validRange: ">= 1",
        meaning: "Maximum buffered async jobs waiting for a Background Worker.",
        example: "queue_capacity: 500 buffers up to 500 pending background jobs.",
        whenIncreased: "Absorbs larger async traffic spikes without rejecting submissions, at higher memory/backlog cost.",
        whenDecreased: "Rejects async job submissions sooner if workers fall behind.",
        tradeOffs: "A large queue only buffers bursts; sustained arrival rates above worker throughput still cause backlog.",
      },
      enqueue_delay_s: {
        key: "enqueue_delay_s",
        label: "Enqueue Delay",
        units: "seconds",
        validRange: ">= 0 (e.g. 0.002s = 2ms)",
        meaning: "Time to place an asynchronous message onto the queue.",
        example: "0.002 seconds equals 2 milliseconds to enqueue.",
        whenIncreased: "Slightly increases producer request time on async edges.",
        whenDecreased: "Makes async handoff nearly instantaneous.",
        tradeOffs: "Typically orders of magnitude smaller than synchronous processing.",
      },
    },
  },
  background_worker: {
    type: "background_worker",
    title: "Background Worker",
    summary: "Consumes asynchronous jobs from a Message Queue and optionally writes to a Database.",
    allowedTargets: ["database"],
    fields: {
      capacity: {
        key: "capacity",
        label: "Worker Concurrency",
        units: "slots (integer)",
        validRange: ">= 1",
        meaning: "Number of concurrent background jobs processed in parallel.",
        example: "2 worker slots at 0.06s (60ms)/job process ~33 jobs/s.",
        whenIncreased: "Drains async Message Queue backlogs faster, but increases DB write load and modeled cost.",
        whenDecreased: "Allows async queue backlog and unfinished jobs to grow under bursty traffic.",
        tradeOffs: "Ensure downstream Database capacity can support increased worker concurrency.",
      },
      service_time_s: {
        key: "service_time_s",
        label: "Job Service Time",
        units: "seconds",
        validRange: ">= 0 (e.g. 0.25s = 250ms)",
        meaning: "Local processing duration per background job (excluding downstream DB time).",
        example: "0.06 seconds equals 60 milliseconds per fulfillment job.",
        whenIncreased: "Lowers worker throughput and grows queue backlog.",
        whenDecreased: "Clears async jobs faster with fewer worker slots.",
        tradeOffs: "Does not directly block synchronous user latency unless worker saturation impacts a shared DB.",
      },
      distribution: {
        key: "distribution",
        label: "Job Service Distribution",
        units: "mode (fixed / exponential / lognormal)",
        validRange: "fixed | exponential | lognormal",
        meaning: "Statistical variability of background job processing time.",
        example: "Fixed 0.25s is deterministic; lognormal models occasional heavy jobs.",
        whenIncreased: "Higher variance creates occasional backlog spikes in the message queue.",
        whenDecreased: "Fixed keeps job processing predictable.",
        tradeOffs: "Variance reveals backlog sensitivity that deterministic averages hide.",
      },
    },
  },
};

export const DESIGNER_CONCEPTS_HELP: MetricHelpSpec[] = [
  {
    key: "connections",
    label: "Synchronous vs. Asynchronous Connections",
    summary: "Solid lines (sync) block the caller until the target responds; dashed lines (async) enqueue work and return.",
    details:
      "Valid flow: Traffic Source → Load Balancer / App Server → Cache / Database (sync) or Message Queue (async) → Background Worker → Database (sync). App Servers support at most 1 synchronous dependency edge.",
  },
  {
    key: "versions_scenarios",
    label: "Architecture Versions & Scenarios",
    summary: "Saved architecture versions are immutable snapshots; scenarios define horizon, warm-up, drain, seed, and chaos.",
    details:
      "Simulation results are tied to a canonical inputHash of the architecture version, scenario settings, and engine version for reproducibility.",
  },
  {
    key: "simulation_horizon",
    label: "Duration, Warm-up, Drain, Seed & Replications",
    summary: "Duration is the simulated horizon (not wall-clock time). Warm-up excludes startup transient bias; drain finishes in-flight requests.",
    details:
      "A fixed seed guarantees reproducible single runs. Replications > 1 run independent seeds to compute 95% confidence intervals.",
  },
];

export const ANALYTICS_HELP: Record<string, MetricHelpSpec> = {
  throughput: {
    key: "throughput",
    label: "Observed Throughput",
    summary: "Successful requests completed per second of the measurement window.",
    details: "Measured over the post-warmup observation window. A succeeded simulation run can still show degraded throughput if the architecture is overloaded.",
  },
  latency: {
    key: "latency",
    label: "Mean & P95 Latency",
    summary: "End-to-end duration of successful requests only (mean and 95th percentile).",
    details: "Rejected, failed, and timed-out requests are counted separately rather than folded into successful-request latency.",
  },
  outcomes: {
    key: "outcomes",
    label: "Request Conservation Outcomes",
    summary: "generated == successful + rejected + failed + timed_out + unfinished.",
    details: "Rejected = queue full; Failed = component outage or network drop; Timed out = exceeded requestTimeoutS; Unfinished = still in flight when horizon ended.",
  },
  occupancy: {
    key: "occupancy",
    label: "Occupancy vs. Local Service Utilization",
    summary: "Total occupancy includes time a slot waits on downstream synchronous calls; local utilization measures only local work.",
    details: "If occupancy is ~100% while local utilization is low, the component is blocked waiting on a downstream dependency (such as Cache or Database).",
  },
  replications: {
    key: "replications",
    label: "Replications & 95% Confidence Intervals",
    summary: "Multiple independent random seeds quantify statistical uncertainty across stochastic arrivals and service times.",
    details: "Single-seed runs reflect one sample path; multi-replication runs report mean and 95% CI bounds.",
  },
  cost: {
    key: "cost",
    label: "Hypothetical Monthly Cost (730h/mo)",
    summary: "Illustrative Decimal128 modeled cost from the active pricing catalog — NOT real cloud billing.",
    details: "Used strictly to compare relative cost-vs-performance trade-offs across candidate architectures.",
  },
  replay: {
    key: "replay",
    label: "X-Ray Topology & Aggregated Traffic Replay",
    summary: "Visualizes per-bucket aggregated simulated request counts (req/bucket) and component utilization/queues.",
    details: "Shows aggregated simulated bucket telemetry rather than live network packets or individual request traces. Red = outage/high saturation, Amber = elevated, Mint = healthy.",
  },
};
