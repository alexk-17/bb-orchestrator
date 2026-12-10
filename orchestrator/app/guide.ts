export const HOW_IT_WORKS = { id: "how-it-works", label: "How it works" } as const;

export const GUIDE_SECTIONS = [
  "start-here",
  "starter-prompts",
  "verify-setup",
  "where-to-work",
  "projects-view",
  "scoping-mode",
  "how-agents-work-and-wake",
  "set-up-coderabbit",
  "set-up-multiplayer",
  "tuning-deliverables",
  "tuning-needs-you-cards",
  "recommended-companion-plugins",
] as const;

export type GuideSection = (typeof GUIDE_SECTIONS)[number];

export function guideSections(markdown: string) {
  return markdown.split(/(?=^## )/m).map((body) => {
    const label = /^## ([^\n]+)/.exec(body)?.[1];
    const id = label?.toLowerCase().replaceAll(" ", "-");
    return { body, label, id, jump: GUIDE_SECTIONS.some((name) => name === id) };
  });
}

const STARTER_BRIEFS = [
  {
    id: "scoping",
    title: "Start in scoping mode",
    when: "Use this when the goal is clear and the plan needs approval before work starts.",
    goal: "Agree on the scope, constraints, and first plan for <your project> with the owner before starting implementation.",
    mode: "scoping",
  },
  {
    id: "bugfix",
    title: "Fix a bug in a repo",
    when: "Use this when you have a specific bug to investigate and fix.",
    goal: "Reproduce and fix <your bug>. Verify the fix with a regression check and deliver the reviewable change with proof.",
    mode: "active",
  },
  {
    id: "feature",
    title: "Build a long-running feature",
    when: "Use this when a feature needs milestones and several rounds of review.",
    goal: "Deliver <your feature> in reviewable milestones. Have the lead track dependencies and present proof at each milestone.",
    mode: "active",
  },
  {
    id: "release",
    title: "Run a release or QA project",
    when: "Use this when a release needs a verification pass and a decision about readiness.",
    goal: "Verify <your release> against <your release criteria>, report failures with evidence, and ask the owner to decide whether to release.",
    mode: "active",
  },
  {
    id: "research",
    title: "Research a question",
    when: "Use this when you need findings or a recommendation before deciding whether to build.",
    goal: "Research <your question> and deliver the findings, sources, and a recommendation. Ask the owner to review the findings before scheduling implementation.",
    mode: "scoping",
  },
] as const;

export const STARTER_PROMPTS = STARTER_BRIEFS.map(({ id, title, when, goal, mode }) => ({
  id,
  title,
  when,
  text: [
    "Chief of Staff, create a project with orch_new_project using this brief.",
    "slug: <your project slug>",
    "title: <your project title>",
    `goal: ${goal}`,
    "repo: <your repo path>",
    `mode: ${mode}`,
    "Confirm it appears in Projects and point me to Start lead.",
  ].join("\n"),
}));

export function copyStarterPrompt(prompt: Pick<(typeof STARTER_PROMPTS)[number], "text">, copy: (content: { text: string }) => Promise<boolean>) {
  return copy({ text: prompt.text });
}
