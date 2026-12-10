import type { Board, Card, Deliverables, NeedsYou, OwnerAction, Projects, Roster } from "../../contract.ts";
import { ownerQueue, projectReviews } from "../../app/owner-queue.ts";

export const FIXTURE_NOW = Date.parse("2026-12-09T18:00:00.000Z");

const hr = (h: number) => FIXTURE_NOW - h * 3600_000;
const min = (m: number) => FIXTURE_NOW - m * 60_000;
const iso = (ms: number) => new Date(ms).toISOString();

type Spec = {
  slug: string;
  leadName: string;
  goal: string;
  stepCur: string;
  threads: number;
  working: number;
  pr?: { number: number; checks: string };
  blocker?: string;
};

const SPECS: Spec[] = [
  {
    slug: "northwind-checkout-orchestration-platform",
    leadName: "Commander Alessandra Vane-Thornton",
    goal: "Roll out idempotent checkout retries and split-tender settlement across regional nodes",
    stepCur: "Verify settlement idempotency under double-submit load",
    threads: 4,
    working: 2,
    pr: { number: 418, checks: "passing" },
  },
  {
    slug: "solstice-billing-ledger",
    leadName: "Maren Halvorsen",
    goal: "Close Q4 ledger reconciliation and cut over immutable invoice numbering",
    stepCur: "Reconcile multi-currency rounding deltas before ledger freeze",
    threads: 3,
    working: 1,
    pr: { number: 209, checks: "passing" },
  },
  {
    slug: "harbor-telemetry-ingestion-service",
    leadName: "Dr. Kenji Takahashi-Sato",
    goal: "Cut ingestion p99 latency below 40 ms with zero dropped trace spans",
    stepCur: "Canary batch compactor on EU-west collector shard",
    threads: 5,
    working: 3,
    pr: { number: 812, checks: "passing" },
  },
  {
    slug: "kestrel-mobile-sync",
    leadName: "Nadia Okafor",
    goal: "Ship offline-first delta sync with deterministic conflict resolution",
    stepCur: "Run 72-hour airplane-mode soak on synthetic mailboxes",
    threads: 3,
    working: 2,
    pr: { number: 504, checks: "passing" },
  },
  {
    slug: "cobalt-permissions-gateway",
    leadName: "Bartholomew Kensington-Smythe",
    goal: "Enforce scoped capability tokens on all internal RPC boundaries",
    stepCur: "Audit service-to-service fallback grants before sunset",
    threads: 2,
    working: 1,
  },
  {
    slug: "cedar-search-indexer",
    leadName: "Priya Subramanian",
    goal: "Upgrade stemming dictionaries and incremental shard compaction",
    stepCur: "Compare recall across 12 locale test corpora",
    threads: 2,
    working: 1,
  },
  {
    slug: "meadow-docs-portal",
    leadName: "Tomasz Zielinski",
    goal: "Publish unified API reference with live schema examples",
    stepCur: "Validate generated OpenAPI snippets and dark-mode contrast",
    threads: 1,
    working: 0,
  },
  {
    slug: "quartz-release-automation-pipeline",
    leadName: "Sora Watanabe",
    goal: "Automate signed release manifests and canary rollback checks",
    stepCur: "Dry-run artifact attestation on release candidate 2",
    threads: 2,
    working: 1,
    pr: { number: 931, checks: "passing" },
  },
];

function card(
  id: string,
  project: string,
  at: number,
  title: string,
  options: Array<{ id: string; label: string; detail?: string; recommended?: boolean }>,
  over: Partial<Card> = {},
): Card {
  return {
    id,
    rev: 1,
    project,
    asker: `lead:${project}`,
    origin: `lead:${project}`,
    title,
    question: title,
    context: "Synthetic fixture context for evaluating grouped Needs you layouts at realistic 25-card scale.",
    options: options.map((o) => ({ id: o.id, label: o.label, detail: o.detail ?? "", recommended: !!o.recommended })),
    allowText: true,
    askedAt: iso(at),
    escalated: false,
    merge: false,
    deferredUntil: null,
    deferred: false,
    returnedAt: null,
    blocks: [],
    prs: [],
    ...over,
  };
}

function action(
  id: string,
  project: string,
  at: number,
  dueAt: number | null,
  title: string,
  command: string,
): OwnerAction {
  return {
    id,
    project,
    key: `key-${id}`,
    title,
    url: null,
    state: "requested",
    actor: "",
    note: "",
    rev: 1,
    updated: at,
    requested_at: at,
    requester: `lead:${project}`,
    due_at: dueAt,
    action: { kind: "command", host: "edge-runner-01", cwd: `/srv/${project}`, command },
  };
}

function review(id: string, project: string, at: number, title: string, summary: string): Deliverables[number] {
  return {
    id,
    project,
    lead: `lead:${project}`,
    leadMon: null,
    title,
    summary,
    state: "review",
    rev: 1,
    createdAt: at,
    updatedAt: at,
    revisions: [
      {
        rev: 1,
        at: iso(at),
        summary,
        proof: [
          { id: `${id}-p1`, kind: "doc", caption: "Verification report", path: `/srv/${project}/report.html`, url: null, hostId: null, pr: null },
          { id: `${id}-p2`, kind: "image", caption: "Before and after capture", path: `/srv/${project}/capture.png`, url: null, hostId: null, pr: null },
        ],
        blocks: [],
        points: [],
        prs: [],
      },
    ],
    feedback: [],
    withdrawn: null,
    next: null,
  };
}

export function buildNeedsYou25Fixture() {
  const projects: Projects = [
    ...SPECS.map((s, idx) => ({
      slug: s.slug,
      priority: idx === 0 ? ("high" as const) : ("normal" as const),
      heldAt: null,
      archivedAt: null,
      mode: "active" as const,
      lead: { address: `lead:${s.slug}`, threadId: `thr_lead_${idx + 1}`, status: s.working > 0 ? "working" : "idle", mon: null },
      threads: s.threads,
      openPlans: idx % 2 === 0 ? 1 : 0,
      status: {
        by: `lead:${s.slug}`,
        goal: s.goal,
        steps: [
          { title: "Scope and schema", state: "done" as const },
          { title: s.stepCur, state: "current" as const },
          { title: "Canary rollout", state: "next" as const },
        ],
        waitingOn: { kind: "owner" as const, ref: null, label: "Waiting on your decisions" },
        waits: [],
        blockers: s.blocker ? [s.blocker] : [],
        updatedAt: min(15 + idx * 18),
      },
      monType: null,
      summary: {
        motion: "moving" as const,
        threads: { working: s.working, total: s.threads },
        leadWorking: s.working > 1,
        needsYou: { count: 0, id: null, title: null, question: null, since: null },
        waits: [],
        blockers: s.blocker ? [s.blocker] : [],
        statusOutOfDate: false,
        done: null,
        last: { text: s.stepCur, at: min(10 + idx * 11) },
        leadIdleSince: min(25 + idx * 9),
      },
      prs: s.pr
        ? [
            {
              number: s.pr.number,
              url: `https://github.com/example-org/${s.slug}/pull/${s.pr.number}`,
              state: "open",
              checks: s.pr.checks,
              review: "approved",
              attention: "ready_to_merge",
            },
          ]
        : [],
    })),
    {
      slug: "amber-archive-migrator",
      priority: "low",
      heldAt: hr(18),
      archivedAt: null,
      mode: "active",
      lead: { address: "lead:amber-archive-migrator", threadId: "thr_lead_9", status: "stopped", mon: null },
      threads: 0,
      openPlans: 0,
      status: null,
      monType: null,
      summary: null,
      prs: [],
    },
  ];

  const roster: Roster = SPECS.map((s, idx) => ({
    threadId: `thr_lead_${idx + 1}`,
    address: `lead:${s.slug}`,
    role: "lead",
    project: s.slug,
    status: s.working > 0 ? "working" : "idle",
    level: 5,
    unread: false,
    priority: idx === 0 ? "high" : "normal",
    form: null,
    mon: null,
    monType: null,
    persona: {
      name: s.leadName,
      title: "Project Lead",
      image: "",
      credit: null,
      team: [],
      partner: null,
      type: null,
    },
  }));

  const cards: Card[] = [
    // 1. northwind-checkout-orchestration-platform (4 cards + 1 deadline action = 5)
    card(
      "d-nw-merge",
      "northwind-checkout-orchestration-platform",
      min(42),
      "Merge PR #418: idempotent checkout retry queue and duplicate-charge guard across regions?",
      [
        { id: "merge", label: "Merge PR #418", recommended: true },
        { id: "hold", label: "Hold for soak" },
      ],
      {
        merge: true,
        blocks: [{ kind: "pr", url: "https://github.com/example-org/northwind-checkout-orchestration-platform/pull/418" }],
        prs: [
          {
            number: 418,
            url: "https://github.com/example-org/northwind-checkout-orchestration-platform/pull/418",
            state: "open",
            checks: "passing",
            attention: "ready_to_merge",
          },
        ],
      },
    ),
    card(
      "d-nw-plan",
      "northwind-checkout-orchestration-platform",
      hr(3),
      "Approve staged regional cutover plan for split-tender settlement webhooks and failover?",
      [
        { id: "approve", label: "Approve plan", recommended: true },
        { id: "revise", label: "Ask for edits" },
      ],
      {
        blocks: [
          {
            kind: "steps",
            title: "Cutover steps",
            items: [
              { text: "Shadow traffic in eu-central for 2 hours" },
              { text: "Flip 10% live settlement webhooks" },
              { text: "Promote to 100% once mismatch rate stays zero" },
            ],
          },
        ],
      },
    ),
    card(
      "d-nw-q1",
      "northwind-checkout-orchestration-platform",
      hr(5),
      "Keep 24-hour idempotency key TTL on card-present fallback retries or extend to 72 hours?",
      [
        { id: "ttl72", label: "Extend to 72h", recommended: true },
        { id: "ttl24", label: "Keep 24h" },
      ],
    ),

    // 2. solstice-billing-ledger (2 cards + 1 overdue action + 1 review = 4)
    card(
      "d-sb-merge",
      "solstice-billing-ledger",
      min(55),
      "Merge PR #209: immutable invoice sequence lock and multi-currency rounding fix?",
      [
        { id: "merge", label: "Merge PR #209", recommended: true },
        { id: "wait", label: "Wait" },
      ],
      {
        merge: true,
        blocks: [{ kind: "pr", url: "https://github.com/example-org/solstice-billing-ledger/pull/209" }],
        prs: [
          {
            number: 209,
            url: "https://github.com/example-org/solstice-billing-ledger/pull/209",
            state: "open",
            checks: "passing",
            attention: "ready_to_merge",
          },
        ],
      },
    ),
    card(
      "d-sb-q1",
      "solstice-billing-ledger",
      hr(7),
      "Should credit-memo adjustments backfill prior closed months or post in the open period?",
      [
        {
          id: "open-period",
          label: "Post adjustments in the current open accounting period with reference link",
          recommended: true,
        },
        { id: "backfill", label: "Backfill closed months" },
      ],
    ),

    // 3. harbor-telemetry-ingestion-service (4 cards)
    card(
      "d-ht-merge",
      "harbor-telemetry-ingestion-service",
      hr(1.5),
      "Merge PR #812: zero-copy protobuf span decoder and adaptive collector backpressure?",
      [
        { id: "merge", label: "Merge PR #812", recommended: true },
        { id: "wait", label: "Hold" },
      ],
      {
        merge: true,
        blocks: [{ kind: "pr", url: "https://github.com/example-org/harbor-telemetry-ingestion-service/pull/812" }],
        prs: [
          {
            number: 812,
            url: "https://github.com/example-org/harbor-telemetry-ingestion-service/pull/812",
            state: "open",
            checks: "passing",
            attention: "ready_to_merge",
          },
        ],
      },
    ),
    card(
      "d-ht-plan",
      "harbor-telemetry-ingestion-service",
      hr(4),
      "Review collector shard rebalancing plan before enabling automatic partition splits?",
      [
        { id: "go", label: "Start rebalance", recommended: true },
        { id: "defer", label: "Wait for weekend" },
      ],
      {
        blocks: [
          {
            kind: "decisions",
            title: "Plan choices",
            items: [
              { text: "Drain two partitions at a time", status: "proposed", why: "Keeps ingestion headroom above 40%" },
              { text: "Cap retry buffer at 512 MiB per shard", status: "proposed", why: "Prevents OOM during burst replay" },
            ],
          },
        ],
      },
    ),
    card(
      "d-ht-q1",
      "harbor-telemetry-ingestion-service",
      hr(6),
      "Drop debug-level healthcheck spans at the edge collector before batch compression?",
      [
        { id: "drop", label: "Drop at edge", recommended: true },
        { id: "keep", label: "Keep sampled" },
      ],
      { escalated: true },
    ),
    card(
      "d-ht-q2",
      "harbor-telemetry-ingestion-service",
      hr(9),
      "Raise trace attribute cardinality limit from 64 to 128 keys for checkout traces?",
      [
        { id: "raise", label: "Raise to 128", recommended: true },
        { id: "keep", label: "Keep 64" },
      ],
    ),

    // 4. kestrel-mobile-sync (2 cards + 1 review = 3)
    card(
      "d-km-merge",
      "kestrel-mobile-sync",
      hr(2),
      "Merge PR #504: deterministic tombstone pruning for 30-day offline sync queues?",
      [
        { id: "merge", label: "Merge PR #504", recommended: true },
        { id: "hold", label: "Wait" },
      ],
      {
        merge: true,
        blocks: [{ kind: "pr", url: "https://github.com/example-org/kestrel-mobile-sync/pull/504" }],
        prs: [
          {
            number: 504,
            url: "https://github.com/example-org/kestrel-mobile-sync/pull/504",
            state: "open",
            checks: "passing",
            attention: "ready_to_merge",
          },
        ],
      },
    ),
    card(
      "d-km-q1",
      "kestrel-mobile-sync",
      hr(8),
      "Prefer SQLite WAL checkpoints on background pause or only after 200 synced frames?",
      [
        { id: "pause", label: "On pause", recommended: true },
        { id: "frames", label: "Every 200" },
      ],
    ),

    // 5. cobalt-permissions-gateway (2 cards + 1 deadline action = 3)
    card(
      "d-cp-plan",
      "cobalt-permissions-gateway",
      hr(5),
      "Approve scoped token rollout plan deprecating wildcard service-account fallback grants?",
      [
        { id: "go", label: "Approve rollout", recommended: true },
        { id: "hold", label: "Delay 1 week" },
      ],
      {
        blocks: [
          {
            kind: "changes",
            title: "Planned changes",
            items: [
              { text: "Require explicit audience claim on RPC tokens", level: "must" },
              { text: "Log legacy wildcard fallback as warning for 48h", level: "should" },
            ],
          },
        ],
      },
    ),
    card(
      "d-cp-q1",
      "cobalt-permissions-gateway",
      hr(11),
      "Reject unsigned clock-skewed tokens strictly beyond 30 seconds or allow 60 seconds?",
      [
        { id: "strict30", label: "Keep 30s", recommended: true },
        { id: "allow60", label: "Allow 60s" },
      ],
    ),

    // 6. cedar-search-indexer (1 card + 1 review = 2)
    card(
      "d-cs-q1",
      "cedar-search-indexer",
      hr(14),
      "Trigger full background reindex for German and Finnish compound-word stemming tonight?",
      [
        { id: "reindex", label: "Reindex now", recommended: true },
        { id: "wait", label: "Wait for Sunday" },
      ],
    ),

    // 7. meadow-docs-portal (2 cards)
    card(
      "d-md-plan",
      "meadow-docs-portal",
      hr(16),
      "Approve documentation IA migration moving webhook reference under Integration Guides?",
      [
        { id: "approve", label: "Approve IA", recommended: true },
        { id: "keep", label: "Keep current" },
      ],
      {
        blocks: [
          {
            kind: "list",
            title: "Redirect map",
            items: [
              { label: "/reference/webhooks -> /guides/webhooks" },
              { label: "/reference/retries -> /guides/idempotency" },
            ],
          },
        ],
      },
    ),
    card(
      "d-md-q1",
      "meadow-docs-portal",
      hr(22),
      "Publish v2.4 SDK changelog banner on the docs homepage ahead of Friday's announcement?",
      [
        { id: "publish", label: "Publish", recommended: true },
        { id: "wait", label: "Wait for Friday" },
      ],
    ),

    // 8. quartz-release-automation-pipeline (2 cards)
    card(
      "d-qr-merge",
      "quartz-release-automation-pipeline",
      hr(10),
      "Merge PR #931: signed SLSA provenance manifests and automated canary rollback hook?",
      [
        { id: "merge", label: "Merge PR #931", recommended: true },
        { id: "wait", label: "Hold" },
      ],
      {
        merge: true,
        blocks: [{ kind: "pr", url: "https://github.com/example-org/quartz-release-automation-pipeline/pull/931" }],
        prs: [
          {
            number: 931,
            url: "https://github.com/example-org/quartz-release-automation-pipeline/pull/931",
            state: "open",
            checks: "passing",
            attention: "ready_to_merge",
          },
        ],
      },
    ),
    card(
      "d-qr-q1",
      "quartz-release-automation-pipeline",
      hr(48),
      "Tag release candidate 2 immediately after attestation passes or hold for Monday morning?",
      [
        { id: "tag", label: "Tag RC2", recommended: true },
        { id: "monday", label: "Wait Monday" },
      ],
    ),
  ];

  const actions: OwnerAction[] = [
    action(
      "act-sb-overdue",
      "solstice-billing-ledger",
      hr(4),
      FIXTURE_NOW - 40 * 60_000,
      "Rotate Q4 settlement signing key before the daily clearing cutoff closes",
      "ledger-cli keys rotate --env prod-clearing",
    ),
    action(
      "act-nw-soon",
      "northwind-checkout-orchestration-platform",
      hr(2),
      FIXTURE_NOW + 35 * 60_000,
      "Confirm regional webhook allowlist update before EU-central traffic shifts",
      "checkout-ops allowlist apply --region eu-central",
    ),
    action(
      "act-cp-due",
      "cobalt-permissions-gateway",
      hr(6),
      FIXTURE_NOW + 6 * 3600_000,
      "Approve temporary break-glass role expiry window for gateway migration",
      "perm-ctl breakglass set-ttl 6h",
    ),
  ];

  const deliverables: Deliverables = [
    review(
      "del-nw-1",
      "northwind-checkout-orchestration-platform",
      hr(2.5),
      "Split-tender double-submit soak test verification",
      "Zero duplicate settlements across 50k synthetic concurrent checkout retries.",
    ),
    review(
      "del-sb-1",
      "solstice-billing-ledger",
      hr(3.5),
      "Quarterly multi-currency ledger reconciliation audit",
      "All 14 currency buckets balance to the cent after rounding patch.",
    ),
    review(
      "del-km-1",
      "kestrel-mobile-sync",
      hr(5),
      "72-hour airplane-mode conflict recovery walkthrough",
      "Recorded merge replay across 400 offline edits with deterministic tie-breaking.",
    ),
    review(
      "del-cs-1",
      "cedar-search-indexer",
      hr(12),
      "12-locale stemming recall and latency benchmark",
      "Recall +4.2% on compound queries with p95 index size within +1.8%.",
    ),
  ];

  const needs: NeedsYou = {
    cards,
    actions,
    deferred: [
      card("d-def-1", "meadow-docs-portal", hr(30), "Archive legacy v1 migration guide?", [{ id: "yes", label: "Archive", recommended: true }], {
        deferred: true,
        deferredUntil: iso(FIXTURE_NOW + 18 * 3600_000),
      }),
    ],
    triaging: [
      {
        id: "d-tri-1",
        title: "Increase staging worker memory cap to 8 GiB?",
        origin: "thread:harbor-telemetry-ingestion-service:14",
        project: "harbor-telemetry-ingestion-service",
        dueAt: iso(FIXTURE_NOW + 4 * 60_000),
      },
    ],
    interactions: [],
    presets: [
      { id: "1h", label: "1 hour", until: iso(FIXTURE_NOW + 3600_000) },
      { id: "evening", label: "This evening", until: iso(FIXTURE_NOW + 4 * 3600_000) },
      { id: "tomorrow", label: "Tomorrow morning", until: iso(FIXTURE_NOW + 15 * 3600_000) },
      { id: "manual", label: "Until I bring it back", until: null },
    ],
    badge: cards.length + actions.length,
  };

  const boardData: Board = {
    rows: [
      {
        id: "r1",
        kind: "done",
        from: "lead:northwind-checkout-orchestration-platform",
        project: "northwind-checkout-orchestration-platform",
        title: "Checkout retry soak reached 50k transactions with 0 duplicates",
        body: "",
        ref: null,
        at: min(28),
      },
      {
        id: "r2",
        kind: "done",
        from: "lead:harbor-telemetry-ingestion-service",
        project: "harbor-telemetry-ingestion-service",
        title: "PR #812 CI passed across all collector benchmarks",
        body: "",
        ref: null,
        at: min(74),
      },
    ],
    dead: [],
    agents: roster,
    rules: [],
    decisions: [],
    watchers: {
      waits: [
        {
          id: "w1",
          owner: "lead:kestrel-mobile-sync",
          ownerLive: true,
          ref: "d-km-merge",
          about: "PR #504",
          prUrl: "https://github.com/example-org/kestrel-mobile-sync/pull/504",
          when: "merged",
          createdAt: hr(2),
          reading: null,
        },
      ],
      jobs: [],
      conditions: [],
    },
  };

  const queue = ownerQueue(needs);
  const reviews = projectReviews(deliverables);
  return { projects, roster, needs, deliverables, boardData, queue, reviews, now: FIXTURE_NOW };
}
