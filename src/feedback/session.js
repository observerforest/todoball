import { draftProblem, environmentIsValid, responseIsValid } from './validation.js';

/**
 * Keep one feedback form entirely in memory; read environment only after opt-in and never retry uncertain delivery.
 * @param {{transport:{environment:Function,submit:Function},now?:()=>Date,id?:()=>string,onChange?:Function}} options Explicit native or fake transport and injectable clock/ID.
 * @returns {object} Form lifecycle and read-only snapshots. An in-flight request must settle before the form can close.
 */
export function createFeedbackSession({ transport, now = () => new Date(), id = () => crypto.randomUUID(), onChange = () => {} }) {
  const initial = () => ({ phase: 'closed', draft: { category: 'bug', area: 'other', message: '', contactEmail: '' }, includeEnvironment: false, environment: null, environmentLoading: false, error: null, reference: null });
  let state = initial(), revision = 0;
  const read = () => structuredClone(state);
  const changed = () => onChange(read());
  return {
    read,
    open() { revision++; state = { ...initial(), phase: 'editing' }; changed(); },
    close() { if (state.phase === 'sending') return false; revision++; state = initial(); changed(); return true; },
    edit(patch) {
      if (state.phase !== 'editing') return;
      for (const key of Object.keys(state.draft)) if (typeof patch[key] === 'string') state.draft[key] = patch[key];
      state.error = null; changed();
    },
    async setEnvironment(enabled) {
      if (state.phase !== 'editing') return;
      const current = ++revision;
      state.includeEnvironment = enabled === true; state.environment = null; state.environmentLoading = enabled === true; state.error = null; changed();
      if (!state.includeEnvironment) return;
      try {
        const environment = await transport.environment();
        if (revision !== current || !state.includeEnvironment || state.phase !== 'editing') return;
        if (!environmentIsValid(environment)) throw Error('Invalid environment response');
        state.environment = { ...environment };
      } catch { if (revision === current) state.error = 'environment_unavailable'; }
      finally { if (revision === current) { state.environmentLoading = false; changed(); } }
    },
    async submit(language) {
      if (state.phase !== 'editing') return;
      state.error = draftProblem(state.draft);
      if (!state.error && state.includeEnvironment && (!state.environment || state.environmentLoading)) state.error = 'environment_unavailable';
      if (state.error) { changed(); return; }
      const reference = id();
      const payload = {
        submission_id: reference, created_at: now().toISOString(), category: state.draft.category, area: state.draft.area,
        message: state.draft.message.trim(), include_environment: state.includeEnvironment, language: language === 'en' ? 'en' : 'zh',
      };
      if (state.draft.contactEmail.trim()) payload.contact_email = state.draft.contactEmail.trim();
      if (state.includeEnvironment) payload.environment = { ...state.environment };
      state.phase = 'sending'; state.reference = reference; state.error = null; changed();
      try {
        const result = await transport.submit(payload);
        if (!responseIsValid(result, reference)) throw Error('Unknown delivery result');
        state.phase = result.status === 'rejected' ? 'editing' : result.status;
        state.error = result.error_code;
      } catch { state.phase = 'unknown'; state.error = 'delivery_unknown'; }
      changed();
    },
  };
}
