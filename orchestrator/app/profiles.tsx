import { Fragment, useId, useState, type FormEvent } from "react";
import type { z } from "zod";
import { ArrowDown, ArrowUp, ChevronDown, Pencil, Plus, Trash2, X } from "lucide-react";
import {
  WRITES,
  type ProfileCatalog,
  type ProfilesViewData,
  type jobMapDeleteBody,
  type jobMapSetBody,
  type profileDeleteBody,
  type profileSaveBody,
} from "../contract.ts";
import { JOB_TYPE_RE, PROFILE_NAME_RE } from "../core/profiles.ts";
import { THREAD_PERMISSION_MODES, THREAD_REASONING, type PermissionMode } from "../core/provider.ts";
import { gate, useGate, write } from "./store.ts";
import { Alert, AlertDescription } from "./ui/alert.tsx";
import { Badge } from "./ui/badge.tsx";
import { Card, CardContent } from "./ui/card.tsx";
import { Checkbox } from "./ui/checkbox.tsx";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "./ui/collapsible.tsx";
import { Dialog, DialogContent, DialogFooter, DialogHeader, DialogTitle } from "./ui/dialog.tsx";
import { Input } from "./ui/input.tsx";
import { Item, ItemActions, ItemContent, ItemFooter, ItemGroup, ItemSeparator, ItemTitle } from "./ui/item.tsx";
import { Label } from "./ui/label.tsx";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "./ui/select.tsx";
import { Btn, Muted, PageError, ReadState, Section, Tag, when } from "./ui.tsx";

type ProfilesQuery = { data: ProfilesViewData | undefined; error: { message: string } | null; refetch: () => Promise<void> };
type CatalogQuery = { data: ProfileCatalog | undefined; error: { message: string } | null; refetch: () => Promise<void> };

const DEFAULT_SENTINEL = "__default__";
const CUSTOM_SENTINEL = "__custom__";

type Draft = {
  editing: boolean;
  name: string;
  provider: string;
  customProvider: boolean;
  model: string;
  customModel: boolean;
  reasoning: string;
  permissionMode: string;
  cachePolicy: string;
  readOnly: boolean;
};

function emptyDraft(catalog: ProfileCatalog | undefined): Draft {
  const first = catalog?.providers.find((p) => p.available) ?? catalog?.providers[0];
  const defModel = first?.models.find((m) => m.isDefault) ?? first?.models[0];
  return {
    editing: false,
    name: "",
    provider: first?.id ?? "",
    customProvider: !first,
    model: defModel?.id ?? "",
    customModel: !defModel,
    reasoning: defModel?.defaultReasoningEffort || DEFAULT_SENTINEL,
    permissionMode: DEFAULT_SENTINEL,
    cachePolicy: DEFAULT_SENTINEL,
    readOnly: false,
  };
}

function draftFromProfile(
  p: ProfilesViewData["profiles"][number],
  catalog: ProfileCatalog | undefined,
): Draft {
  const prov = catalog?.providers.find((x) => x.id === p.provider);
  const hasModel = !!prov?.models.some((m) => m.id === p.model || m.model === p.model);
  return {
    editing: true,
    name: p.name,
    provider: p.provider,
    customProvider: !prov,
    model: p.model,
    customModel: !hasModel,
    reasoning: p.reasoning ?? DEFAULT_SENTINEL,
    permissionMode: p.permissionMode ?? DEFAULT_SENTINEL,
    cachePolicy: p.cachePolicy ?? DEFAULT_SENTINEL,
    readOnly: p.readOnly,
  };
}

export function ProfilesView({
  q,
  catalog,
  refetchAll,
  embedded = false,
}: {
  q: ProfilesQuery;
  catalog: CatalogQuery;
  refetchAll: () => void;
  embedded?: boolean;
}) {
  useGate();
  const data = q.data;
  const cat = catalog.data;
  const busy = gate.lock !== null;

  const [dialogOpen, setDialogOpen] = useState(false);
  const [draft, setDraft] = useState<Draft>(() => emptyDraft(cat));
  const [formError, setFormError] = useState<string | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);

  const [jobName, setJobName] = useState("");
  const [jobProfile, setJobProfile] = useState("");
  const [jobError, setJobError] = useState<string | null>(null);
  const [fallbackPick, setFallbackPick] = useState<Record<string, string>>({});
  const [historyOpen, setHistoryOpen] = useState(false);

  const nameId = useId();
  const providerId = useId();
  const modelId = useId();
  const effortId = useId();
  const permId = useId();
  const cacheId = useId();
  const jobInputId = useId();
  const jobProfileId = useId();

  const providers = cat?.providers ?? [];
  const selectedProvider = providers.find((p) => p.id === draft.provider);
  const models = selectedProvider?.models ?? [];
  const selectedModel = models.find((m) => m.id === draft.model || m.model === draft.model);
  const effortOptions =
    selectedModel && selectedModel.reasoningDiscovery === "known"
      ? selectedModel.supportedReasoningEfforts
      : [...THREAD_REASONING];
  const cacheOpt = selectedModel?.cachePolicyOption ?? null;

  const cacheProviders = providers.filter((p) => p.models.some((m) => m.cachePolicyOption !== null)).map((p) => p.id);

  const openNew = () => {
    setDraft(emptyDraft(cat));
    setFormError(null);
    setDialogOpen(true);
  };

  const openEdit = (p: ProfilesViewData["profiles"][number]) => {
    setDraft(draftFromProfile(p, cat));
    setFormError(null);
    setDialogOpen(true);
  };

  const onProviderPick = (val: string) => {
    if (val === CUSTOM_SENTINEL) {
      setDraft((d) => ({ ...d, customProvider: true, customModel: true, provider: "", model: "", cachePolicy: DEFAULT_SENTINEL }));
      return;
    }
    const prov = providers.find((p) => p.id === val);
    const def = prov?.models.find((m) => m.isDefault) ?? prov?.models[0];
    setDraft((d) => ({
      ...d,
      customProvider: false,
      provider: val,
      customModel: !def,
      model: def?.id ?? "",
      reasoning: def?.defaultReasoningEffort || DEFAULT_SENTINEL,
      cachePolicy: DEFAULT_SENTINEL,
    }));
  };

  const onModelPick = (val: string) => {
    if (val === CUSTOM_SENTINEL) {
      setDraft((d) => ({ ...d, customModel: true, model: "", cachePolicy: DEFAULT_SENTINEL }));
      return;
    }
    const m = models.find((x) => x.id === val);
    const nextReasoning =
      m && m.reasoningDiscovery === "known" && dMatchesEffort(draft.reasoning, m.supportedReasoningEfforts)
        ? draft.reasoning
        : m?.defaultReasoningEffort || DEFAULT_SENTINEL;
    setDraft((d) => ({
      ...d,
      customModel: false,
      model: val,
      reasoning: nextReasoning,
      cachePolicy: DEFAULT_SENTINEL,
    }));
  };

  const submitProfile = async (e: FormEvent) => {
    e.preventDefault();
    const name = draft.name.trim().toLowerCase();
    const provider = draft.provider.trim();
    const model = draft.model.trim();
    if (!PROFILE_NAME_RE.test(name)) {
      setFormError("Name: lowercase letters, digits or hyphens (1–40 chars).");
      return;
    }
    if (!provider) {
      setFormError("Pick or enter a provider.");
      return;
    }
    if (!model) {
      setFormError("Pick or enter a model.");
      return;
    }
    setFormError(null);
    const body: z.input<typeof profileSaveBody> = {
      name,
      provider,
      model,
      reasoning: draft.reasoning === DEFAULT_SENTINEL ? null : draft.reasoning,
      permissionMode: draft.permissionMode === DEFAULT_SENTINEL ? null : (draft.permissionMode as PermissionMode),
      cachePolicy: draft.cachePolicy === DEFAULT_SENTINEL ? null : draft.cachePolicy,
      readOnly: draft.readOnly,
    };
    const out = await write(WRITES.profileSave, body, { kind: "other", where: "profiles-dialog", after: refetchAll });
    if (!out) return;
    if (!out.ok) {
      setFormError(out.message);
      return;
    }
    const warnings = (out.result as { warnings?: string[] } | undefined)?.warnings ?? [];
    setSaveNote(warnings.length ? warnings.join(" ") : null);
    setDialogOpen(false);
  };

  const removeProfile = (name: string) => {
    setSaveNote(null);
    const body: z.input<typeof profileDeleteBody> = { name };
    void write(WRITES.profileDelete, body, { kind: "other", where: "profiles", after: refetchAll });
  };

  const submitJob = async (e: FormEvent) => {
    e.preventDefault();
    const job = jobName.trim().toLowerCase();
    if (!JOB_TYPE_RE.test(job)) {
      setJobError("Job: lowercase letters, digits or hyphens (1–40 chars).");
      return;
    }
    if (!jobProfile) {
      setJobError("Pick a profile.");
      return;
    }
    setJobError(null);
    const body: z.input<typeof jobMapSetBody> = { job, profile: jobProfile };
    const out = await write(WRITES.jobMapSet, body, { kind: "other", where: "profiles", after: refetchAll });
    if (out?.ok) setJobName("");
  };

  const saveMapping = (job: string, profile: string, fallbacks: string[]) => {
    const body: z.input<typeof jobMapSetBody> = { job, profile, fallbacks };
    void write(WRITES.jobMapSet, body, { kind: "other", where: "profiles", after: refetchAll });
  };

  const remapJob = (m: ProfilesViewData["mappings"][number], profile: string) => {
    const nextFallbacks = (m.fallbacks ?? []).filter((f) => f !== profile);
    saveMapping(m.job, profile, nextFallbacks);
  };

  const addFallback = (m: ProfilesViewData["mappings"][number]) => {
    const picked = fallbackPick[m.job];
    if (!picked) return;
    const current = m.fallbacks ?? [];
    if (picked === m.profile || current.includes(picked)) return;
    setFallbackPick((prev) => ({ ...prev, [m.job]: "" }));
    saveMapping(m.job, m.profile, [...current, picked]);
  };

  const removeFallback = (m: ProfilesViewData["mappings"][number], index: number) => {
    const next = (m.fallbacks ?? []).filter((_, i) => i !== index);
    saveMapping(m.job, m.profile, next);
  };

  const moveFallback = (m: ProfilesViewData["mappings"][number], index: number, delta: -1 | 1) => {
    const next = [...(m.fallbacks ?? [])];
    const targetIdx = index + delta;
    if (targetIdx < 0 || targetIdx >= next.length) return;
    const [moved] = next.splice(index, 1);
    next.splice(targetIdx, 0, moved!);
    saveMapping(m.job, m.profile, next);
  };

  const removeJob = (job: string) => {
    const body: z.input<typeof jobMapDeleteBody> = { job };
    void write(WRITES.jobMapDelete, body, { kind: "other", where: "profiles", after: refetchAll });
  };

  const profileByName = new Map((data?.profiles ?? []).map((p) => [p.name, p] as const));

  return (
    <div className={embedded ? "flex w-full min-w-0 flex-col gap-4" : "mx-auto flex w-full max-w-3xl min-w-0 flex-col gap-4 pb-8"} data-profiles-page="">
      <div className="flex flex-wrap items-center justify-between gap-2">
        {embedded ? <h2 className="m-0 text-sm font-semibold">Agent profiles</h2> : <h1 className="m-0 text-base font-semibold">Profiles</h1>}
        <Btn tone="primary" icon={<Plus className="size-4" />} data-profile-new="" className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={openNew}>
          New profile
        </Btn>
      </div>

      <PageError where="profiles" />

      {saveNote ? (
        <Alert>
          <AlertDescription>{saveNote}</AlertDescription>
        </Alert>
      ) : null}

      {!data ? (
        <ReadState q={q} what="agent profiles" />
      ) : (
        <>
          <Section title="Agent profiles" count={data.profiles.length} data-profiles-section="">
            {data.profiles.length === 0 ? (
              <Muted>No profiles yet.</Muted>
            ) : (
              <ItemGroup>
                {data.profiles.map((p, idx) => {
                  const prov = providers.find((x) => x.id === p.provider);
                  const mod = prov?.models.find((m) => m.id === p.model || m.model === p.model);
                  const cacheUnsupported = Boolean(p.cachePolicy && prov && mod && !mod.cachePolicyOption);
                  return (
                    <Fragment key={p.name}>
                      {idx > 0 ? <ItemSeparator /> : null}
                      <Item size="sm" className="min-w-0 flex-wrap items-start gap-2 px-0" data-profile-row={p.name}>
                        <ItemContent className="min-w-0 flex-1 basis-48">
                          <ItemTitle className="min-w-0 flex-wrap gap-2">
                            <span className="font-medium [overflow-wrap:anywhere]">{p.name}</span>
                            <span className="orch-mono text-muted-foreground [overflow-wrap:anywhere]">
                              {p.provider} / {p.model}
                            </span>
                          </ItemTitle>
                          <ItemFooter className="min-w-0 flex-wrap justify-start gap-1.5 text-xs text-muted-foreground">
                            {p.reasoning ? <Tag>{p.reasoning}</Tag> : <Tag>default effort</Tag>}
                            {p.permissionMode ? <Tag>{p.permissionMode}</Tag> : null}
                            {p.readOnly ? <Tag>read-only</Tag> : null}
                            {p.cachePolicy ? (
                              <Tag>{cacheUnsupported ? `cache: ${p.cachePolicy} (omitted)` : `cache: ${p.cachePolicy}`}</Tag>
                            ) : null}
                            <span>{when(p.updatedAt)}</span>
                          </ItemFooter>
                        </ItemContent>
                        <ItemActions className="shrink-0">
                          <Btn size="sm" icon={<Pencil className="size-3.5" />} aria-label={`Edit ${p.name}`} data-profile-edit={p.name} className="[@media(pointer:coarse)]:min-h-11" disabled={busy} onClick={() => openEdit(p)}>
                            Edit
                          </Btn>
                          <Btn size="sm" tone="danger" icon={<Trash2 className="size-3.5" />} aria-label={`Delete ${p.name}`} data-profile-delete={p.name} className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11" disabled={busy} onClick={() => removeProfile(p.name)} />
                        </ItemActions>
                      </Item>
                    </Fragment>
                  );
                })}
              </ItemGroup>
            )}
          </Section>

          <Section title="Job mapping" count={data.mappings.length} data-job-map-section="">
            <form onSubmit={(e) => void submitJob(e)} className="mb-4 grid grid-cols-1 gap-2 sm:grid-cols-[1fr_1fr_auto] sm:items-end" data-job-map-form="">
              <div className="grid min-w-0 gap-1">
                <Label htmlFor={jobInputId} className="text-xs font-normal text-muted-foreground">
                  Job type
                </Label>
                <Input
                  id={jobInputId}
                  name="job"
                  data-job-input=""
                  className="min-w-0 [@media(pointer:coarse)]:min-h-11"
                  value={jobName}
                  onChange={(e) => setJobName(e.target.value)}
                  maxLength={40}
                  placeholder="e.g. review"
                  disabled={busy || data.profiles.length === 0}
                />
              </div>
              <div className="grid min-w-0 gap-1">
                <Label htmlFor={jobProfileId} className="text-xs font-normal text-muted-foreground">
                  Profile
                </Label>
                <Select value={jobProfile} onValueChange={setJobProfile} disabled={busy || data.profiles.length === 0}>
                  <SelectTrigger id={jobProfileId} className="w-full min-w-0 [@media(pointer:coarse)]:min-h-11" data-job-profile-select="">
                    <SelectValue placeholder={data.profiles.length ? "Choose profile" : "Add a profile first"} />
                  </SelectTrigger>
                  <SelectContent>
                    {data.profiles.map((p) => (
                      <SelectItem key={p.name} value={p.name}>
                        {p.name}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>
              <Btn type="submit" tone="primary" data-job-save="" className="[@media(pointer:coarse)]:min-h-11" disabled={busy || data.profiles.length === 0}>
                Save
              </Btn>
              {jobError ? <p className="m-0 text-xs text-(--orch-danger) sm:col-span-3">{jobError}</p> : null}
            </form>

            {data.mappings.length === 0 ? (
              <Muted>No job mappings yet.</Muted>
            ) : (
              <ItemGroup>
                {data.mappings.map((m, idx) => {
                  const target = profileByName.get(m.profile);
                  const fallbacks = m.fallbacks ?? [];
                  const used = new Set([m.profile, ...fallbacks]);
                  const availableFallbacks = data.profiles.filter((p) => !used.has(p.name));
                  const chosenFallback = fallbackPick[m.job] ?? "";
                  const canAddFallback = Boolean(chosenFallback && availableFallbacks.some((p) => p.name === chosenFallback));
                  return (
                    <Fragment key={m.job}>
                      {idx > 0 ? <ItemSeparator /> : null}
                      <div className="flex min-w-0 flex-col gap-2.5 py-3" data-job-row={m.job}>
                        <div className="flex min-w-0 flex-wrap items-center justify-between gap-2">
                          <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-x-2 gap-y-1">
                            <span className="font-medium [overflow-wrap:anywhere]" data-job-name={m.job}>
                              {m.job}
                            </span>
                            <span className="text-xs text-muted-foreground">{m.updatedBy}</span>
                            <span className="text-xs text-muted-foreground">{when(m.updatedAt)}</span>
                          </div>
                          <Btn
                            size="sm"
                            tone="danger"
                            icon={<Trash2 className="size-3.5" />}
                            aria-label={`Remove ${m.job}`}
                            data-job-delete={m.job}
                            className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                            disabled={busy}
                            onClick={() => removeJob(m.job)}
                          />
                        </div>

                        <ol className="m-0 flex min-w-0 list-none flex-col gap-1.5 p-0" data-job-chain={m.job}>
                          <li
                            className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-muted/30 px-2.5 py-2"
                            data-job-primary={m.job}
                          >
                            <div className="flex min-w-0 flex-1 basis-44 flex-wrap items-center gap-2">
                              <Badge variant="default" className="shrink-0">
                                1 · Primary
                              </Badge>
                              <Select value={m.profile} onValueChange={(v) => remapJob(m, v)} disabled={busy}>
                                <SelectTrigger
                                  size="sm"
                                  className="w-auto max-w-full min-w-28 [@media(pointer:coarse)]:min-h-11"
                                  aria-label={`Primary profile for ${m.job}`}
                                  data-job-select={m.job}
                                >
                                  <SelectValue placeholder={m.profile}>{m.profile}</SelectValue>
                                </SelectTrigger>
                                <SelectContent>
                                  {data.profiles.map((p) => (
                                    <SelectItem key={p.name} value={p.name}>
                                      {p.name}
                                    </SelectItem>
                                  ))}
                                </SelectContent>
                              </Select>
                              {target ? (
                                <span className="orch-mono min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                                  {target.provider} / {target.model}
                                </span>
                              ) : null}
                            </div>
                          </li>

                          {fallbacks.map((fbName, fbIdx) => {
                            const fbProfile = profileByName.get(fbName);
                            return (
                              <li
                                key={fbName}
                                className="flex min-w-0 flex-wrap items-center justify-between gap-2 rounded-md border border-border bg-background px-2.5 py-2"
                                data-job-fallback={`${m.job}:${fbIdx}`}
                              >
                                <div className="flex min-w-0 flex-1 basis-40 flex-wrap items-center gap-2">
                                  <Badge variant="secondary" className="shrink-0" data-fallback-step={String(fbIdx + 1)}>
                                    {fbIdx + 2} · Fallback {fbIdx + 1}
                                  </Badge>
                                  <span className="font-medium [overflow-wrap:anywhere]">{fbName}</span>
                                  {fbProfile ? (
                                    <span className="orch-mono min-w-0 text-muted-foreground [overflow-wrap:anywhere]">
                                      {fbProfile.provider} / {fbProfile.model}
                                    </span>
                                  ) : null}
                                </div>
                                <div className="flex shrink-0 items-center gap-1">
                                  <Btn
                                    size="sm"
                                    tone="outline"
                                    icon={<ArrowUp className="size-3.5" />}
                                    aria-label={`Move fallback ${fbName} up for ${m.job}`}
                                    data-fallback-up={`${m.job}:${fbIdx}`}
                                    className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                                    disabled={busy || fbIdx === 0}
                                    onClick={() => moveFallback(m, fbIdx, -1)}
                                  />
                                  <Btn
                                    size="sm"
                                    tone="outline"
                                    icon={<ArrowDown className="size-3.5" />}
                                    aria-label={`Move fallback ${fbName} down for ${m.job}`}
                                    data-fallback-down={`${m.job}:${fbIdx}`}
                                    className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                                    disabled={busy || fbIdx === fallbacks.length - 1}
                                    onClick={() => moveFallback(m, fbIdx, 1)}
                                  />
                                  <Btn
                                    size="sm"
                                    tone="ghost"
                                    icon={<X className="size-3.5" />}
                                    aria-label={`Remove fallback ${fbName} from ${m.job}`}
                                    data-fallback-remove={`${m.job}:${fbIdx}`}
                                    className="[@media(pointer:coarse)]:min-h-11 [@media(pointer:coarse)]:min-w-11"
                                    disabled={busy}
                                    onClick={() => removeFallback(m, fbIdx)}
                                  />
                                </div>
                              </li>
                            );
                          })}
                        </ol>

                        {availableFallbacks.length > 0 ? (
                          <div className="flex min-w-0 flex-wrap items-center gap-2" data-job-fallback-add={m.job}>
                            <Select
                              value={chosenFallback}
                              onValueChange={(v) => setFallbackPick((prev) => ({ ...prev, [m.job]: v }))}
                              disabled={busy}
                            >
                              <SelectTrigger
                                size="sm"
                                className="min-w-44 flex-1 sm:max-w-56 [@media(pointer:coarse)]:min-h-11"
                                aria-label={`Add fallback for ${m.job}`}
                                data-fallback-select={m.job}
                              >
                                <SelectValue placeholder="Choose fallback" />
                              </SelectTrigger>
                              <SelectContent>
                                {availableFallbacks.map((p) => (
                                  <SelectItem key={p.name} value={p.name}>
                                    {p.name}
                                  </SelectItem>
                                ))}
                              </SelectContent>
                            </Select>
                            <Btn
                              size="sm"
                              tone="outline"
                              icon={<Plus className="size-3.5" />}
                              data-fallback-add-btn={m.job}
                              className="[@media(pointer:coarse)]:min-h-11"
                              disabled={busy || !canAddFallback}
                              onClick={() => addFallback(m)}
                            >
                              Add fallback
                            </Btn>
                          </div>
                        ) : null}
                      </div>
                    </Fragment>
                  );
                })}
              </ItemGroup>
            )}
          </Section>

          <p className="m-0 px-1 text-xs text-muted-foreground" data-cache-support-note="">
            Cache policy:{" "}
            {cacheProviders.length
              ? `supported by ${cacheProviders.join(", ")}; omitted on other providers.`
              : "no current provider advertises a cache policy option; passed only when supported."}
          </p>

          {data.history.length > 0 ? (
            <Collapsible open={historyOpen} onOpenChange={setHistoryOpen}>
              <Card>
                <CardContent className="pt-4">
                  <CollapsibleTrigger asChild>
                    <Btn tone="ghost" size="sm" className="w-full justify-between px-0 font-medium [@media(pointer:coarse)]:min-h-11" data-history-toggle="">
                      <span>History ({data.history.length})</span>
                      <ChevronDown className={historyOpen ? "size-4 rotate-180 transition-transform" : "size-4 transition-transform"} />
                    </Btn>
                  </CollapsibleTrigger>
                  <CollapsibleContent className="pt-3">
                    <ItemGroup>
                      {data.history.slice(0, 20).map((h, idx) => (
                        <Fragment key={h.seq}>
                          {idx > 0 ? <ItemSeparator /> : null}
                          <Item size="sm" className="min-w-0 px-0 py-2">
                            <ItemContent className="min-w-0">
                              <ItemTitle className="min-w-0 flex-wrap gap-1.5 text-xs font-normal">
                                <Tag>{h.kind}</Tag>
                                <span className="font-medium [overflow-wrap:anywhere]">
                                  {h.action} {h.name}
                                </span>
                                <span className="text-muted-foreground">by {h.by}</span>
                                <span className="text-muted-foreground">{when(h.at)}</span>
                              </ItemTitle>
                            </ItemContent>
                          </Item>
                        </Fragment>
                      ))}
                    </ItemGroup>
                  </CollapsibleContent>
                </CardContent>
              </Card>
            </Collapsible>
          ) : null}
        </>
      )}

      <Dialog open={dialogOpen} onOpenChange={setDialogOpen}>
        <DialogContent data-profile-dialog="">
          <DialogHeader>
            <DialogTitle>{draft.editing ? `Edit ${draft.name}` : "New profile"}</DialogTitle>
          </DialogHeader>
          <form id="profile-editor-form" onSubmit={(e) => void submitProfile(e)} className="grid gap-3">
            <div className="grid gap-1">
              <Label htmlFor={nameId} className="text-xs font-normal text-muted-foreground">
                Name
              </Label>
              <Input
                id={nameId}
                name="name"
                data-profile-name=""
                className="min-w-0 [@media(pointer:coarse)]:min-h-11"
                value={draft.name}
                disabled={draft.editing || busy}
                onChange={(e) => setDraft((d) => ({ ...d, name: e.target.value }))}
                maxLength={40}
                placeholder="e.g. deep-work"
              />
            </div>

            <div className="grid gap-1">
              <Label htmlFor={providerId} className="text-xs font-normal text-muted-foreground">
                Provider
              </Label>
              {providers.length > 0 && !draft.customProvider ? (
                <Select value={draft.provider} onValueChange={onProviderPick} disabled={busy}>
                  <SelectTrigger id={providerId} className="w-full min-w-0 [@media(pointer:coarse)]:min-h-11" data-profile-provider="">
                    <SelectValue placeholder="Choose provider" />
                  </SelectTrigger>
                  <SelectContent>
                    {providers.map((p) => (
                      <SelectItem key={p.id} value={p.id}>
                        {p.displayName || p.id} ({p.id}){p.available ? "" : " — unavailable"}
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_SENTINEL}>Other provider…</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="flex gap-2">
                  <Input
                    id={providerId}
                    name="provider"
                    data-profile-provider-input=""
                    value={draft.provider}
                    onChange={(e) => setDraft((d) => ({ ...d, provider: e.target.value }))}
                    placeholder="Provider id"
                    disabled={busy}
                  />
                  {providers.length > 0 ? (
                    <Btn size="sm" onClick={() => setDraft((d) => ({ ...d, customProvider: false, provider: providers[0]!.id }))}>
                      List
                    </Btn>
                  ) : null}
                </div>
              )}
            </div>

            <div className="grid gap-1">
              <Label htmlFor={modelId} className="text-xs font-normal text-muted-foreground">
                Model
              </Label>
              {models.length > 0 && !draft.customModel ? (
                <Select value={draft.model} onValueChange={onModelPick} disabled={busy}>
                  <SelectTrigger id={modelId} className="w-full min-w-0 [@media(pointer:coarse)]:min-h-11" data-profile-model="">
                    <SelectValue placeholder="Choose model" />
                  </SelectTrigger>
                  <SelectContent>
                    {models.map((m) => (
                      <SelectItem key={m.id} value={m.id}>
                        {m.displayName !== m.id ? `${m.displayName} (${m.id})` : m.id}
                      </SelectItem>
                    ))}
                    <SelectItem value={CUSTOM_SENTINEL}>Other model…</SelectItem>
                  </SelectContent>
                </Select>
              ) : (
                <div className="flex gap-2">
                  <Input
                    id={modelId}
                    name="model"
                    data-profile-model-input=""
                    value={draft.model}
                    onChange={(e) => setDraft((d) => ({ ...d, model: e.target.value }))}
                    placeholder="Model id"
                    disabled={busy}
                  />
                  {models.length > 0 ? (
                    <Btn size="sm" onClick={() => setDraft((d) => ({ ...d, customModel: false, model: models[0]!.id }))}>
                      List
                    </Btn>
                  ) : null}
                </div>
              )}
            </div>

            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div className="grid gap-1">
                <Label htmlFor={effortId} className="text-xs font-normal text-muted-foreground">
                  Effort
                </Label>
                <Select value={draft.reasoning} onValueChange={(v) => setDraft((d) => ({ ...d, reasoning: v }))} disabled={busy}>
                  <SelectTrigger id={effortId} className="w-full min-w-0 [@media(pointer:coarse)]:min-h-11" data-profile-effort="">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_SENTINEL}>Model default</SelectItem>
                    {effortOptions.map((r) => (
                      <SelectItem key={r} value={r}>
                        {r}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              </div>

              <div className="grid gap-1">
                <Label htmlFor={permId} className="text-xs font-normal text-muted-foreground">
                  Permission mode
                </Label>
                <Select value={draft.permissionMode} onValueChange={(v) => setDraft((d) => ({ ...d, permissionMode: v }))} disabled={busy}>
                  <SelectTrigger id={permId} className="w-full min-w-0 [@media(pointer:coarse)]:min-h-11" data-profile-permission="">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_SENTINEL}>Default</SelectItem>
                    {THREAD_PERMISSION_MODES.map((m) => {
                      const unsupported = selectedProvider && selectedProvider.permissionModes.length > 0 && !selectedProvider.permissionModes.includes(m);
                      return (
                        <SelectItem key={m} value={m}>
                          {unsupported ? `${m} (unsupported)` : m}
                        </SelectItem>
                      );
                    })}
                  </SelectContent>
                </Select>
              </div>
            </div>

            <div className="grid gap-1">
              <Label className="min-h-6 cursor-pointer font-normal [@media(pointer:coarse)]:min-h-11">
                <Checkbox
                  name="readOnly"
                  data-profile-readonly=""
                  checked={draft.readOnly}
                  disabled={busy}
                  onCheckedChange={(c) => setDraft((d) => ({ ...d, readOnly: c === true }))}
                />
                Read-only tools
                {selectedModel && !selectedModel.readOnlySupported ? (
                  <span className="text-xs text-muted-foreground">(unsupported by this provider)</span>
                ) : null}
              </Label>
            </div>

            <div className="grid gap-1">
              <Label htmlFor={cacheId} className="text-xs font-normal text-muted-foreground">
                Cache policy
              </Label>
              {cacheOpt ? (
                <Select value={draft.cachePolicy} onValueChange={(v) => setDraft((d) => ({ ...d, cachePolicy: v }))} disabled={busy}>
                  <SelectTrigger id={cacheId} className="w-full min-w-0 [@media(pointer:coarse)]:min-h-11" data-profile-cache="">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={DEFAULT_SENTINEL}>Provider default</SelectItem>
                    {cacheOpt.values.map((v) => (
                      <SelectItem key={v} value={v}>
                        {v}
                      </SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              ) : (
                <div className="flex items-center justify-between gap-2 rounded-md border px-3 py-2 text-xs text-muted-foreground">
                  <span>Not supported by this provider</span>
                  {draft.cachePolicy !== DEFAULT_SENTINEL ? (
                    <Btn size="sm" tone="ghost" onClick={() => setDraft((d) => ({ ...d, cachePolicy: DEFAULT_SENTINEL }))}>
                      Clear
                    </Btn>
                  ) : null}
                </div>
              )}
            </div>

            {formError ? (
              <Alert variant="destructive" data-profile-error="">
                <AlertDescription>{formError}</AlertDescription>
              </Alert>
            ) : null}
          </form>
          <DialogFooter>
            <Btn disabled={busy} onClick={() => setDialogOpen(false)}>
              Cancel
            </Btn>
            <Btn type="submit" form="profile-editor-form" tone="primary" data-profile-save="" disabled={busy}>
              Save
            </Btn>
          </DialogFooter>
        </DialogContent>
      </Dialog>
    </div>
  );
}

function dMatchesEffort(current: string, supported: readonly string[]): boolean {
  return current === DEFAULT_SENTINEL || supported.includes(current);
}
