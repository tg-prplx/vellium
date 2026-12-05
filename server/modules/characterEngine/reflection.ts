import { db } from "../../db.js";
import { CE_RELATIONSHIP_DIMENSIONS, CE_TRAITS, type CeCharacterState, type CeMemory, type CeSubsystemFlags, type CeTrait, type CharacterEngineSettings } from "../../../src/shared/types/characterEngine.js";
import { entityKey, type ResolveContext } from "./analysis.js";
import { callHelperJson } from "./model.js";
import { clampTraitStep, MIN_TRAIT_EVIDENCE } from "./personality.js";
import { describeRelationship, newRelationship } from "./relationships.js";
import { contentHash, insertEvent, insertGoal, insertMemory, listBeliefs, listGoals, listVisibleMemories, type Scope } from "./repository.js";
import { jaccard, tokenSet, truncate } from "./text.js";

/*
 * Periodic reflection: a helper model reviews recent significant memories and
 * proposes conclusions. Insights become *reflective* memories with their own
 * confidence and links to the source memories — never objective facts. Trait
 * changes need repeated evidence and are bounded by the development layer.
 */

export const REFLECTION_MARKER = "Character reflection task";

function arr(raw: unknown): unknown[] { return Array.isArray(raw) ? raw : []; }
function obj(raw: unknown): Record<string, unknown> { return raw && typeof raw === "object" && !Array.isArray(raw) ? raw as Record<string, unknown> : {}; }
function num(raw: unknown, fallback: number, lo: number, hi: number) { const value = Number(raw); return Number.isFinite(value) ? Math.max(lo, Math.min(hi, value)) : fallback; }
function str(raw: unknown, max: number) { return typeof raw === "string" ? truncate(raw, max) : ""; }

const schema = {
  type: "object",
  properties: {
    insights: { type: "array", items: { type: "object", properties: { content: { type: "string" }, confidence: { type: "number" }, importance: { type: "number" }, emotional_impact: { type: "number" }, sources: { type: "array", items: { type: "string" } }, entities: { type: "array", items: { type: "string" } } }, required: ["content", "sources"] } },
    relationship_shifts: { type: "array", items: { type: "object", properties: { target: { type: "string" }, deltas: { type: "object", additionalProperties: { type: "number" } }, reason: { type: "string" } }, required: ["target", "deltas"] } },
    belief_revisions: { type: "array", items: { type: "object", properties: { ref: { type: "string" }, confidence_delta: { type: "number" }, reason: { type: "string" }, new_statement: { type: "string" } }, required: ["ref"] } },
    new_goals: { type: "array", items: { type: "object", properties: { title: { type: "string" }, kind: { type: "string" }, horizon: { type: "string" }, priority: { type: "number" } }, required: ["title"] } },
    unresolved_conflicts: { type: "array", items: { type: "string" } },
    trait_proposals: { type: "array", items: { type: "object", properties: { trait: { type: "string" }, delta: { type: "number" }, reason: { type: "string" }, evidence: { type: "array", items: { type: "string" } } }, required: ["trait", "delta", "evidence"] } },
    development_note: { type: "string" }
  },
  required: ["insights"]
};

export interface ReflectionResult { insights: number; events: number; goals: number }

export async function runReflection(params: {
  scope: Scope;
  name: string;
  userName: string;
  settings: Record<string, unknown>;
  engine: CharacterEngineSettings;
  subsystems: CeSubsystemFlags;
  state: CeCharacterState | null;
  resolve: ResolveContext;
  sinceMessageIds: Set<string>;
  fallbackAnchor: { id: string; position: number };
}): Promise<ReflectionResult> {
  const all = listVisibleMemories(params.scope);
  const recent = all.filter((memory) => memory.type !== "reflective" && memory.sourceMessageIds.some((id) => params.sinceMessageIds.has(id)));
  const pool = (recent.length >= 2 ? recent : all.filter((memory) => memory.type !== "reflective"))
    .sort((a, b) => b.importance - a.importance).slice(0, 18).sort((a, b) => a.position - b.position);
  if (pool.length < 2) return { insights: 0, events: 0, goals: 0 };
  const priorInsights = all.filter((memory) => memory.type === "reflective").slice(-5);
  const beliefs = params.subsystems.beliefs ? listBeliefs(params.scope).filter((belief) => belief.status === "active").slice(-8) : [];
  const goals = params.subsystems.goals ? listGoals(params.scope).filter((goal) => goal.status === "active").slice(-6) : [];
  const memoryRefs = new Map<string, CeMemory>();
  const beliefRefs = new Map<string, string>();
  const lines: string[] = [`Character: ${params.name}. User persona: ${params.userName}.`];
  if (params.state) {
    lines.push(`Mood: ${params.state.moodSummary}.`);
    for (const rel of params.state.relationships.slice(0, 5)) {
      const record = { ...newRelationship(rel.target, rel.targetName), stable: rel.stable, momentary: rel.momentary };
      lines.push(`Toward ${rel.target === "user" ? params.userName : rel.targetName}: ${describeRelationship(record)}.`);
    }
  }
  lines.push("", "Recent significant memories:");
  pool.forEach((memory, index) => { const ref = `M${index + 1}`; memoryRefs.set(ref.toLowerCase(), memory); lines.push(`[${ref}] ${truncate(memory.content, 240)}`); });
  if (priorInsights.length) { lines.push("", "Earlier conclusions:"); for (const memory of priorInsights) lines.push(`- ${truncate(memory.content, 200)}`); }
  if (beliefs.length) { lines.push("", "Beliefs:"); beliefs.forEach((belief, index) => { const ref = `B${index + 1}`; beliefRefs.set(ref.toLowerCase(), belief.id); lines.push(`[${ref}] ${truncate(belief.statement, 200)} (${belief.kind})`); }); }
  if (goals.length) { lines.push("", "Active goals:"); for (const goal of goals) lines.push(`- ${truncate(goal.title, 160)}`); }

  const system = [
    `${REFLECTION_MARKER}. Reflect privately as ${params.name} on the accumulated experience below.`,
    "Find: new conclusions about self/others/the world (insights, each citing source memory refs M..), lasting shifts in how they see someone (relationship_shifts with small deltas -0.3..0.3), beliefs that now look doubtful or confirmed (belief_revisions on B.. refs), new goals and unresolved conflicts.",
    params.subsystems.development
      ? "trait_proposals only for traits shown by REPEATED experience across several memories (openness, conscientiousness, extraversion, agreeableness, neuroticism; delta -0.05..0.05; cite at least two evidence refs). development_note: one sentence on how they are changing, or empty."
      : "Do not propose personality changes.",
    "Insights are subjective and may be wrong; set confidence accordingly. Prefer few, meaningful items. Return ONLY JSON."
  ].join("\n");

  const raw = await callHelperJson({ settings: params.settings, engine: params.engine, system, user: lines.join("\n"), schemaName: "character_reflection", schema, maxTokens: Math.min(params.engine.analysisMaxTokens, 1200) });
  const anchorFor = (memories: CeMemory[]) => {
    const latest = memories.filter((memory) => memory.anchorMessageId).sort((a, b) => b.position - a.position)[0];
    return latest ? { id: latest.anchorMessageId as string, position: latest.position } : params.fallbackAnchor;
  };
  const poolAnchor = anchorFor(pool);
  const result: ReflectionResult = { insights: 0, events: 0, goals: 0 };
  const existingInsights = priorInsights.map((memory) => tokenSet(memory.content));
  db.transaction(() => {
    for (const item of arr(raw.insights).slice(0, 4)) {
      const insight = obj(item);
      const content = str(insight.content, 360);
      const sources = arr(insight.sources).map((ref) => memoryRefs.get(String(ref).toLowerCase())).filter((memory): memory is CeMemory => Boolean(memory));
      if (!content || !sources.length) continue;
      if (existingInsights.some((words) => jaccard(words, tokenSet(content)) >= 0.7)) continue;
      const anchor = anchorFor(sources);
      insertMemory(params.scope, {
        type: "reflective", content, origin: "reflection",
        importance: num(insight.importance, 0.6, 0.2, 0.95),
        emotionalImpact: num(insight.emotional_impact, 0, -1, 1),
        // A conclusion is never as certain as an observation.
        confidence: Math.min(0.85, num(insight.confidence, 0.6, 0.05, 1)),
        entities: arr(insight.entities).map((entity) => str(entity, 60)).filter(Boolean).slice(0, 8),
        tags: ["reflection"],
        sourceMessageIds: [...new Set(sources.flatMap((memory) => memory.sourceMessageIds))],
        sourceMemoryIds: sources.map((memory) => memory.id),
        anchorMessageId: anchor.id, position: anchor.position
      });
      existingInsights.push(tokenSet(content));
      result.insights += 1;
    }
    if (params.subsystems.relationships) {
      arr(raw.relationship_shifts).slice(0, 4).forEach((item, index) => {
        const shift = obj(item);
        const target = entityKey(str(shift.target, 60), params.resolve);
        if (!target || target.key === `char:${params.scope.characterId}`) return;
        const deltas: Record<string, number> = {};
        for (const [key, value] of Object.entries(obj(shift.deltas))) {
          if ((CE_RELATIONSHIP_DIMENSIONS as readonly string[]).includes(key) && Number.isFinite(Number(value))) deltas[key] = Math.max(-0.3, Math.min(0.3, Number(value)));
        }
        if (!Object.keys(deltas).length) return;
        const reason = str(shift.reason, 220);
        if (insertEvent(params.scope, { kind: "relationship", target: target.key, payload: { target: target.key, name: target.name, deltas, interpretation: reason, reflection: true },
          reason, importance: 0.6, anchorMessageId: poolAnchor.id, position: poolAnchor.position,
          idempotencyKey: `reflect:${poolAnchor.id}:${params.scope.characterId}:rel:${target.key}:${index}` })) result.events += 1;
      });
    }
    if (params.subsystems.beliefs) {
      arr(raw.belief_revisions).slice(0, 4).forEach((item, index) => {
        const revision = obj(item);
        const beliefId = beliefRefs.get(String(revision.ref || "").toLowerCase());
        if (!beliefId) return;
        const statement = str(revision.new_statement, 300);
        if (insertEvent(params.scope, { kind: "belief", target: beliefId, payload: { delta: num(revision.confidence_delta, 0, -0.4, 0.4), evidence: str(revision.reason, 200), statement: statement || undefined, reflection: true },
          reason: str(revision.reason, 200) || "Reconsidered", anchorMessageId: poolAnchor.id, position: poolAnchor.position,
          idempotencyKey: `reflect:${poolAnchor.id}:${params.scope.characterId}:belief:${beliefId}:${index}` })) result.events += 1;
      });
    }
    if (params.subsystems.goals) {
      const active = listGoals(params.scope).filter((goal) => goal.status === "active").map((goal) => tokenSet(goal.title));
      const add = (title: string, kind: "inner_conflict" | "desire" | "intention", priority: number, horizon: "short" | "long") => {
        if (!title || active.some((words) => jaccard(words, tokenSet(title)) >= 0.6)) return;
        insertGoal(params.scope, { title, description: "", kind, horizon, priority, completionCriteria: "", anchorMessageId: poolAnchor.id, position: poolAnchor.position });
        active.push(tokenSet(title));
        result.goals += 1;
      };
      for (const item of arr(raw.new_goals).slice(0, 2)) {
        const goal = obj(item);
        add(str(goal.title, 160), goal.kind === "desire" ? "desire" : "intention", num(goal.priority, 0.5, 0, 1), goal.horizon === "long" ? "long" : "short");
      }
      for (const conflict of arr(raw.unresolved_conflicts).slice(0, 2)) add(str(conflict, 160), "inner_conflict", 0.5, "long");
    }
    if (params.subsystems.development) {
      arr(raw.trait_proposals).slice(0, 3).forEach((item, index) => {
        const proposal = obj(item);
        const trait = String(proposal.trait || "") as CeTrait;
        if (!(CE_TRAITS as readonly string[]).includes(trait)) return;
        const evidence = arr(proposal.evidence).map((ref) => memoryRefs.get(String(ref).toLowerCase())).filter(Boolean).length;
        const delta = clampTraitStep(Number(proposal.delta));
        if (!delta || evidence < MIN_TRAIT_EVIDENCE) return;
        if (insertEvent(params.scope, { kind: "trait", target: trait, payload: { deltas: { [trait]: delta }, evidence }, reason: str(proposal.reason, 220),
          importance: 0.5, anchorMessageId: poolAnchor.id, position: poolAnchor.position,
          idempotencyKey: `reflect:${poolAnchor.id}:${params.scope.characterId}:trait:${trait}:${index}` })) result.events += 1;
      });
      const note = str(raw.development_note, 280);
      if (note && insertEvent(params.scope, { kind: "trait_note", payload: { note }, reason: note, anchorMessageId: poolAnchor.id, position: poolAnchor.position,
        idempotencyKey: `reflect:${poolAnchor.id}:${params.scope.characterId}:note:${contentHash(note).slice(0, 10)}` })) result.events += 1;
    }
  })();
  return result;
}
