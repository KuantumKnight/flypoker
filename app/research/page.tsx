import type { Metadata } from "next";
import Link from "next/link";
import { openingHand } from "@/lib/recordings";
import manifest from "@/artifacts/readout-male-cns-gpu/manifest.json";
import evaluation from "@/public/research/evaluation.json";

export const metadata: Metadata = {
  title: "Model card and evaluation | Fly Poker",
  description: "Read how Fly Poker turns engineered poker-state features into MaleCNS activity readouts, and what the benchmark results do and do not show.",
};

const format = (value: number) => value.toFixed(3);
const percent = (value: number) => `${(value * 100).toFixed(1)}%`;

export default function ResearchPage() {
  const benchmark = evaluation as Evaluation;
  const models = Object.entries(benchmark.models);
  const flybrain = benchmark.models.flybrain_reservoir;
  const featureOnly = benchmark.models.feature_only;
  const randomReservoir = benchmark.models.random_reservoir;
  return <main className="app-shell research-page">
    <header className="topbar"><Link className="brand-lockup replay-back" href="/">← FLY / POKER</Link><span className="live-status">METHODS / MODEL CARD</span></header>
    <section className="research-hero">
      <p className="eyebrow">READOUT MODEL CARD / VERSION {manifest.artifact_version.toUpperCase()}</p>
      <h1>How the flies<br /><em>play poker.</em></h1>
      <p className="lede">Each virtual fly runs a separate copy of the same neural network. Its wiring comes from the MaleCNS fruit fly connectome. A trained classifier turns the activity of that network into a poker decision.</p>
      <div className="research-links"><Link href={`/replay/${openingHand}`}>WATCH A HAND ↗</Link><a href="https://github.com/KuantumKnight/flypoker" target="_blank" rel="noreferrer">SOURCE AND METHODS ↗</a></div>
    </section>

    <section className="research-content" aria-label="Fly Poker research model card">
      <div className="research-callout"><span className="panel-kicker">INTERPRETATION</span><p>The scores measure <strong>agreement with a hand-coded poker policy</strong>. They tell us how well a model imitates those decisions. Whether a biological fly could learn poker is outside this experiment.</p></div>

      <section className="research-section"><div className="research-section-head"><span className="panel-kicker">01 / RELEASED ARTIFACT</span><h2>Readout results</h2><p>The training manifest reports a random sample of decision states. Related states can appear in both training and testing. The second benchmark holds out whole hands.</p></div>
        <div className="research-stat-grid">
          <ResearchStat label="ACTION MACRO-F1" value={format(manifest.metrics.action_macro_f1)} detail="three action classes" />
          <ResearchStat label="SIZING MACRO-F1" value={format(manifest.metrics.sizing_macro_f1)} detail="four sizing classes" />
          <ResearchStat label="RAW ACTION LEGALITY" value={percent(manifest.metrics.raw_action_legal_rate)} detail="before the live safety clamp" />
          <ResearchStat label="POST-GUARD LEGALITY" value={percent(manifest.metrics.legal_action_rate)} detail="measured after legal-action clamp" />
        </div>
        <dl className="research-facts">
          <Fact label="Training samples" value={manifest.samples.toLocaleString()} />
          <Fact label="Training seed" value={String(manifest.training_seed)} />
          <Fact label="Input schema" value={manifest.encoder_schema} />
          <Fact label="Reservoir" value="MaleCNS descending-neuron activity · FlyBrain · six-lane batch" />
          <Fact label="Dataset" value={manifest.dataset ?? "Seeded synthetic public poker states"} />
          <Fact label="Training split" value={manifest.evaluation_split ?? "Stratified random-state holdout (25%)"} />
          <Fact label="Readout" value="Standardized logistic regression on 64 PCA components" />
          <Fact label="Connectome SHA-256" value={manifest.connectome_sha256} mono />
        </dl>
      </section>

      <section className="research-section"><div className="research-section-head"><span className="panel-kicker">02 / INPUT AND TEACHER</span><h2>Engineered cues, fixed wiring</h2></div>
        <div className="research-method-grid">
          <article><h3>What one seat receives</h3><p>The encoder uses a seat’s own cards, the shared board, stack sizes, position and public betting history. The current engine estimates equity by sampling 256 possible deals with uniform unknown cards. It counts a tied pot in proportion to the seat’s share.</p><p className="method-code">13-state feature vector → 50 pulses × 20 ms → LC10a · LPLC1 · LPLC2 · LC4</p></article>
          <article><h3>What supplies the labels</h3><p>A set of rules compares estimated equity with pot odds and applies a different risk profile at each seat. Training and evaluation used their own approximate equity features. The two older replays also retain their original estimates.</p><p>PokerKit checks the legal moves and settles the pots.</p></article>
          <article><h3>What the neural model does</h3><p>The connections in the MaleCNS network stay fixed. Encoded pulses activate six FlyBrain simulations. PCA compresses the activity of descending neurons into 64 components, which logistic regression uses to predict the action and bet size.</p><p>The six playing styles come from the training labels.</p></article>
        </div>
      </section>

      <section className="research-section"><div className="research-section-head"><span className="panel-kicker">03 / GROUPED HOLDOUT</span><h2>Does the reservoir add signal?</h2><p>{benchmark.hands_per_seed} seeded PokerKit hands per run. Each hand goes entirely into training or testing. Linear action and sizing readouts are fit independently for every seed and representation.</p></div>
        <div className="research-benchmark-result"><span className="panel-kicker">CURRENT RESULT</span><p>The FlyBrain model trails both controls. Its action macro-F1 is <strong>{meanStd(flybrain.action_macro_f1)}</strong>, compared with <strong>{meanStd(featureOnly.action_macro_f1)}</strong> for feature-only and <strong>{meanStd(randomReservoir.action_macro_f1)}</strong> for the random reservoir. Sizing follows the same pattern. The simpler feature-only model scores higher on this task.</p></div>
        <div className="research-benchmark-meta"><span><b>Seeds</b> {benchmark.seeds.join(" · ")}</span><span><b>States</b> {benchmark.runs.map((run) => run.decision_states.toLocaleString()).join(" · ")} decision states per run</span><span><b>Split</b> 75 / 25 by complete hand</span></div>
        <div className="research-table-wrap"><table className="research-table"><thead><tr><th scope="col">Representation</th><th scope="col">Action macro-F1</th><th scope="col">Sizing macro-F1</th><th scope="col">Raw action legality</th><th scope="col">Post-guard legality</th></tr></thead><tbody>{models.map(([name, values]) => <tr key={name}><th scope="row">{displayName(name)}</th><td>{meanStd(values.action_macro_f1)}</td><td>{meanStd(values.sizing_macro_f1)}</td><td>{meanStd(values.raw_action_legal_rate, true)}</td><td>{meanStd(values.legal_action_rate, true)}</td></tr>)}</tbody></table></div>
        <div className="research-runs"><details><summary>Per-seed results and split sizes</summary><div className="research-table-wrap"><table className="research-table"><thead><tr><th scope="col">Seed</th><th scope="col">Decisions</th><th scope="col">Train / holdout hands</th><th scope="col">FlyBrain action F1</th><th scope="col">Feature-only action F1</th><th scope="col">Random-reservoir action F1</th><th scope="col">Shuffled-label action F1</th></tr></thead><tbody>{benchmark.runs.map((run) => <tr key={run.seed}><th scope="row">{run.seed}</th><td>{run.decision_states}</td><td>{run.train_hands} / {run.holdout_hands}</td><td>{run.representations.flybrain_reservoir ? format(run.representations.flybrain_reservoir.action_macro_f1) : "Not run"}</td><td>{format(run.representations.feature_only.action_macro_f1)}</td><td>{format(run.representations.random_reservoir.action_macro_f1)}</td><td>{format(run.representations.shuffled_label_control.action_macro_f1)}</td></tr>)}</tbody></table></div></details></div>
        <p className="research-caveat"><strong>Raw legality</strong> measures how often a prediction is legal in the current game. The guard replaces illegal moves before PokerKit receives them. A 100% post-guard score confirms that check worked.</p>
      </section>

      <section className="research-section"><div className="research-section-head"><span className="panel-kicker">04 / LIMITS</span><h2>What would change the claim?</h2></div><ul className="research-limit-list">{benchmark.limitations.map((item) => <li key={item}>{item}</li>)}<li>Use the grouped benchmark to judge how well predictions generalize to unseen hands.</li><li>A stronger claim about cognition would require behavioral experiments with flies, pre-registered hypotheses, and comparisons against suitable non-neural controls.</li></ul></section>

      <section className="research-section research-source"><span className="panel-kicker">REPRODUCIBILITY / GENERATED WITH</span><p><code>training/train_readouts.py</code> · <code>training/evaluate_readouts.py</code> · PokerKit {benchmark.pokerkit_version} · connectome <code>{manifest.connectome_sha256.slice(0, 16)}…</code></p><p>{benchmark.teacher}. <a href="/research/evaluation.json" download>Download the per-seed results (JSON)</a>.</p></section>
    </section>
    <footer className="footer-note"><span>ENGINEERED READOUTS / NOT A CLAIM OF FLY INTELLIGENCE</span><Link href="/">RETURN TO THE TABLE ↗</Link></footer>
  </main>;
}

type MetricSummary = { mean: number; std: number };
type ModelMetrics = { action_macro_f1: MetricSummary; sizing_macro_f1: MetricSummary; raw_action_legal_rate: MetricSummary; legal_action_rate: MetricSummary };
type Evaluation = {
  hands_per_seed: number;
  seeds: number[];
  pokerkit_version: string;
  teacher: string;
  limitations: string[];
  models: Record<string, ModelMetrics>;
  runs: Array<{
    seed: number;
    decision_states: number;
    train_hands: number;
    holdout_hands: number;
    representations: Record<string, { action_macro_f1: number; sizing_macro_f1: number; raw_action_legal_rate: number; legal_action_rate: number }>;
  }>;
};

function ResearchStat({ label, value, detail }: { label: string; value: string; detail: string }) {
  return <div className="research-stat"><span>{label}</span><strong>{value}</strong><small>{detail}</small></div>;
}

function Fact({ label, value, mono = false }: { label: string; value: string; mono?: boolean }) {
  return <div><dt>{label}</dt><dd className={mono ? "mono-value" : ""}>{value}</dd></div>;
}

function meanStd(metric: MetricSummary, asPercent = false) {
  const value = (number: number) => asPercent ? percent(number) : format(number);
  return `${value(metric.mean)} ± ${value(metric.std)}`;
}

function displayName(name: string) {
  return ({ flybrain_reservoir: "FlyBrain reservoir", feature_only: "Feature-only", random_reservoir: "Random reservoir", shuffled_label_control: "Shuffled-label control" } as Record<string, string>)[name] ?? name;
}
