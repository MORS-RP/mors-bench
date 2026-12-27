// Capability identifiers of the MORS Bench Capability Manifest 0.1 registry (§5).
// Kept equal to the spec tables and the manifest schema by test/capabilities.test.mjs.
export const REGISTRY = Object.freeze([
  'budget.calls', 'budget.context', 'budget.lore', 'budget.memory', 'budget.response', 'budget.time',
  'input.character', 'input.documents', 'input.greeting', 'input.group', 'input.history', 'input.lore',
  'input.memory', 'input.persona', 'input.preset', 'input.scenario', 'input.state', 'model.auxiliary',
  'model.auxiliary_scripted', 'model.endpoint', 'model.parameters', 'model.scripted', 'model.seed', 'model.select',
  'observe.auxiliary', 'observe.cost', 'observe.errors', 'observe.latency', 'observe.lore_candidates',
  'observe.lore_delivered', 'observe.lore_selected', 'observe.memory', 'observe.memory_reads',
  'observe.memory_writes', 'observe.model_calls', 'observe.model_input', 'observe.origins', 'observe.prompt',
  'observe.raw_reply', 'observe.rejections', 'observe.reply', 'observe.request', 'observe.state',
  'observe.state_changes', 'observe.stored_reply', 'observe.summaries', 'observe.token_usage', 'observe.truncation',
  'session.clone', 'session.create', 'session.isolate', 'session.reset', 'session.restart', 'session.restore',
  'session.save', 'turn.assistant', 'turn.branch', 'turn.continue', 'turn.delete', 'turn.edit', 'turn.generate',
  'turn.preview', 'turn.regenerate', 'turn.reprocess', 'turn.settle', 'turn.speaker', 'turn.swipe', 'turn.user'
]);
