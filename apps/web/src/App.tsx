import type { AiAssistRequest } from '@studio/contracts';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { Dialog } from './components/ui/Dialog.js';
import { fetchHealth, type HealthState } from './api/health-client.js';
import {
  adoptProposal,
  authenticate,
  disconnect,
  executeRequest,
  exportStoredPlaywright,
  getAiStatus,
  getAuthStatus,
  getCollection,
  getOperationAuth,
  getRun,
  importSpec,
  listAuthProfiles,
  listCollections,
  listCredentials,
  listEnvironments,
  listRuns,
  previewAiContext,
  requestAiAssist,
} from './api/studio-client.js';
import { AiPanel } from './components/AiPanel.js';
import { AppShell } from './components/AppShell.js';
import { AuthManagerPanel, type OperationAuthSummary } from './components/AuthManagerPanel.js';
import { DeleteDefinitionConfirm } from './components/ConfirmDialog.js';
import { CollectionExplorer } from './components/CollectionExplorer.js';
import { CollectionSummaryCard } from './components/CollectionSummaryCard.js';
import { GenerationDialog } from './components/GenerationDialog.js';
import { GenerationSummary } from './components/GenerationSummary.js';
import { ExportView } from './components/ExportView.js';
import { ImportPanel, MAX_UPLOAD_BYTES } from './components/ImportPanel.js';
import { OverviewPanel } from './components/OverviewPanel.js';
import { PreflightDialogView } from './components/PreflightDialog.js';
import { RequestBuilder } from './components/RequestBuilder.js';
import { ResponseViewer } from './components/ResponseViewer.js';
import { RunHistory } from './components/RunHistory.js';
import { RunSummaryPanel } from './components/RunSummaryPanel.js';
import { SecurityPanel } from './components/SecurityPanel.js';
import { TestCaseForm } from './components/TestCaseForm.js';
import { TestDesignPanel } from './components/TestDesignPanel.js';
import { TestRunnerPanel } from './components/TestRunnerPanel.js';
import { operationAuthById, operationAuthKey } from './state/auth-state.js';
import { caseOrigin, eligibleCaseIds } from './state/suite-state.js';
import { createSuiteEffects, type SuiteEffects } from './state/suite-effects.js';
import {
  activeEnvironment,
  workEnvironment,
  initialStudioState,
  MAX_EXPORT_CASES,
  selectedOperation,
  studioReducer,
  toExecuteRequest,
  toStoredExportRequest,
  type StudioView,
} from './state/studio-state.js';

export function App() {
  const [health, setHealth] = useState<HealthState | { kind: 'loading' }>({ kind: 'loading' });
  const [state, dispatch] = useReducer(studioReducer, initialStudioState);
  const [confirmingUnsafe, setConfirmingUnsafe] = useState(false);
  const [authRefresh, setAuthRefresh] = useState(0);
  const [authNow, setAuthNow] = useState(() => Date.now());
  const tokens = useRef(0);
  const nextToken = (): number => (tokens.current += 1);
  // The suite effects read the latest state when they run, not the render they were created in.
  const stateRef = useRef(state);
  useEffect(() => {
    stateRef.current = state;
  }, [state]);
  // One instance for the app's lifetime: the effects keep the latest-reload token, which must be shared by every call.
  const effectsRef = useRef<SuiteEffects | undefined>(undefined);
  const suite = useCallback((): SuiteEffects => {
    effectsRef.current ??= createSuiteEffects({ dispatch, getState: () => stateRef.current, nextToken: () => (tokens.current += 1) });
    return effectsRef.current;
  }, []);
  const reloadSuite = useCallback((): Promise<void> => suite().reloadSuite(), [suite]);
  const adoptingRef = useRef(new Set<string>());
  const [adopting, setAdopting] = useState<string[]>([]);
  const [deletingCaseId, setDeletingCaseId] = useState<string | undefined>(undefined);

  const openCollection = useCallback(async (id: string): Promise<void> => {
    const token = (tokens.current += 1);
    dispatch({ type: 'collection-open-started', token });
    const opened = await getCollection(id);
    if (opened.ok) dispatch({ type: 'collection-opened', token, collection: opened.data });
    else dispatch({ type: 'import-failed', token, error: opened.error });
  }, []);

  useEffect(() => {
    void fetchHealth().then(setHealth);
    void getAiStatus().then((r) => dispatch(r.ok ? { type: 'ai-status-loaded', status: r.data } : { type: 'ai-status-failed', error: r.error }));
    void listEnvironments().then((r) => r.ok && dispatch({ type: 'environments-loaded', environments: r.data }));
    void listCredentials().then((r) => r.ok && dispatch({ type: 'credentials-loaded', credentials: r.data }));
    void Promise.all([listAuthProfiles(), getAuthStatus()]).then(([profiles, statuses]) => {
      if (profiles.ok && statuses.ok) dispatch({ type: 'auth-profiles-loaded', profiles: profiles.data.profiles, statuses: statuses.data.statuses });
    });
    void listCollections().then(async (r) => {
      if (!r.ok) return;
      dispatch({ type: 'collections-loaded', collections: r.data });
      const first = r.data[0];
      if (first === undefined) return;
      await openCollection(first.id);
    });
  }, [openCollection]);

  useEffect(() => {
    const timer = setInterval(() => setAuthNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);

  const authCollectionId = state.activeCollection?.id;
  const { workEnvironmentId } = state;
  const { selectedProfileId } = state.auth;
  useEffect(() => {
    if (authCollectionId === undefined || workEnvironmentId === '') return;
    const token = (tokens.current += 1);
    dispatch({ type: 'operation-auth-started', token });
    void getOperationAuth({
      collectionId: authCollectionId,
      environmentId: workEnvironmentId,
      ...(selectedProfileId === '' ? {} : { credentialRef: selectedProfileId, authIntent: 'configured' as const }),
    }).then((r) => {
      const key = operationAuthKey(authCollectionId, workEnvironmentId, selectedProfileId);
      dispatch(r.ok ? { type: 'operation-auth-loaded', token, key, response: r.data } : { type: 'operation-auth-failed', token, error: r.error });
    });
  }, [authCollectionId, workEnvironmentId, selectedProfileId, authRefresh]);

  const viewingReports = state.ui.view === 'reports';
  const lastRunId = state.run.kind === 'result' ? state.run.run.id : undefined;
  useEffect(() => {
    if (!viewingReports) return;
    void listRuns().then((r) => dispatch(r.ok ? { type: 'runs-loaded', response: r.data } : { type: 'runs-failed', error: r.error }));
  }, [viewingReports, lastRunId]);

  useEffect(() => {
    if (authCollectionId !== undefined && workEnvironmentId !== '') void reloadSuite();
  }, [authCollectionId, workEnvironmentId, reloadSuite]);

  async function onAuthenticate(profileId: string): Promise<void> {
    dispatch({ type: 'auth-action-started', profileId, action: 'authenticate' });
    const kind = state.auth.profiles.find((p) => p.id === profileId)?.kind;
    const r = await authenticate({ profileId, ...(kind === 'token-acquisition' && state.activeCollection !== undefined ? { collectionId: state.activeCollection.id } : {}) });
    if (r.ok) dispatch({ type: 'auth-status-updated', status: r.data });
    else dispatch({ type: 'auth-action-failed', error: r.error });
    setAuthNow(Date.now());
    setAuthRefresh((n) => n + 1);
  }

  async function onDisconnect(profileId: string): Promise<void> {
    dispatch({ type: 'auth-action-started', profileId, action: 'disconnect' });
    const r = await disconnect({ profileId });
    if (r.ok) dispatch({ type: 'auth-status-updated', status: r.data.status, remoteRevocation: r.data.remoteRevocation });
    else dispatch({ type: 'auth-action-failed', error: r.error });
    setAuthNow(Date.now());
    setAuthRefresh((n) => n + 1);
  }

  async function runImport(req: Parameters<typeof importSpec>[0]): Promise<void> {
    const token = nextToken();
    dispatch({ type: 'import-started', token });
    const r = await importSpec(req);
    if (r.ok) dispatch({ type: 'import-succeeded', token, response: r.data });
    else dispatch({ type: 'import-failed', token, error: r.error });
  }

  async function onFile(file: File): Promise<void> {
    if (file.size > MAX_UPLOAD_BYTES) {
      dispatch({ type: 'import-failed', token: state.loadToken, error: { code: 'PAYLOAD_TOO_LARGE', message: 'File exceeds the 1 MiB limit' } });
      return;
    }
    await runImport({ source: 'file', filename: file.name, content: await file.text() });
  }

  const operation = selectedOperation(state);
  const deletingCase = state.suite.list.kind === 'ok' ? state.suite.list.response.testCases.find((c) => c.id === deletingCaseId) : undefined;

  async function onSend(confirmStateChange = false): Promise<void> {
    if (state.activeCollection === undefined || operation === undefined || state.draft === undefined) return;
    const token = nextToken();
    dispatch({ type: 'execute-started', token });
    const r = await executeRequest(toExecuteRequest(state.draft, state.activeCollection.id, operation.id, { confirmStateChange }));
    if (r.ok) dispatch({ type: 'execute-succeeded', token, result: r.data });
    else dispatch({ type: 'execute-failed', token, error: r.error });
  }

  async function onOpenRun(id: string): Promise<void> {
    const r = await getRun(id);
    if (r.ok) dispatch({ type: 'history-run-opened', run: r.data });
    else dispatch({ type: 'runs-failed', error: r.error });
  }

  async function onExport(): Promise<void> {
    const request = toStoredExportRequest(state);
    if (request === undefined || request.refs.length > MAX_EXPORT_CASES) return;
    const token = nextToken();
    dispatch({ type: 'export-started', token });
    const r = await exportStoredPlaywright(request);
    if (r.ok) dispatch({ type: 'export-succeeded', token, response: r.data });
    else dispatch({ type: 'export-failed', token, error: r.error });
  }

  async function onAdoptProposal(proposalId: string): Promise<void> {
    if (state.activeCollection === undefined || state.workEnvironmentId === '' || adoptingRef.current.has(proposalId)) return;
    // Marked before the await: the server creates a new case on every call, so a second click must not reach it.
    adoptingRef.current.add(proposalId);
    setAdopting([...adoptingRef.current]);
    try {
      const r = await adoptProposal({ collectionId: state.activeCollection.id, proposalId, environmentId: state.workEnvironmentId });
      if (!r.ok) return void dispatch({ type: 'suite-notice', notice: `${r.error.code}: ${r.error.message}` });
      dispatch({ type: 'ai-proposal-adopted', proposalId });
      await suite().afterMutation('Added AI proposal as a review-required test case');
    } finally {
      adoptingRef.current.delete(proposalId);
      setAdopting([...adoptingRef.current]);
    }
  }

  const designedCases = state.suite.list.kind === 'ok' ? state.suite.list.response.testCases : undefined;
  const designed =
    designedCases === undefined
      ? undefined
      : {
          generated: designedCases.filter((c) => caseOrigin(c) === 'generated').length,
          manual: designedCases.filter((c) => caseOrigin(c) === 'manual').length,
          modified: designedCases.filter((c) => caseOrigin(c) === 'modified').length,
        };

  const authById = operationAuthById(state.auth);
  const operationSummary: OperationAuthSummary | undefined =
    state.activeCollection === undefined
      ? undefined
      : {
          requiresAuth: state.activeCollection.operations.filter((o) => o.requiresAuth && !o.authOptional).length,
          optional: state.activeCollection.operations.filter((o) => o.requiresAuth && o.authOptional).length,
          public: state.activeCollection.operations.filter((o) => !o.requiresAuth).length,
          schemes: [...new Set(state.activeCollection.operations.flatMap((o) => o.security.flatMap((r) => r.schemes.map((s) => s.name))))],
        };

  const authCheck = operation === undefined ? undefined : authById.get(operation.id);
  async function onAiPreview(req: AiAssistRequest): Promise<void> {
    const token = nextToken();
    dispatch({ type: 'ai-preview-started', token });
    const r = await previewAiContext(req);
    if (r.ok) dispatch({ type: 'ai-preview-succeeded', token, response: r.data });
    else dispatch({ type: 'ai-preview-failed', token, error: r.error });
  }

  async function onAiAssist(req: AiAssistRequest): Promise<void> {
    const token = nextToken();
    dispatch({ type: 'ai-assist-started', token });
    const r = await requestAiAssist(req);
    if (r.ok) dispatch({ type: 'ai-assist-succeeded', token, response: r.data });
    else dispatch({ type: 'ai-assist-failed', token, error: r.error });
  }

  const coverageRequest: Extract<AiAssistRequest, { action: 'coverage-suggestions' }> | undefined =
    state.activeCollection !== undefined && operation !== undefined && (state.draft?.environmentId ?? '') !== ''
      ? { action: 'coverage-suggestions', collectionId: state.activeCollection.id, operationId: operation.id, environmentId: state.draft?.environmentId ?? '' }
      : undefined;
  const lastRun = state.run.kind === 'result' ? state.run.run : undefined;

  const { view } = state.ui;
  const navigate = (to: StudioView): void => dispatch({ type: 'view-changed', view: to });
  const environment = activeEnvironment(state);
  const suiteEnvironment = workEnvironment(state);
  const collection = state.activeCollection;
  const generation = state.suite.generation;
  const pairwiseExecuted: Record<string, number> = {};
  for (const r of lastRun?.results ?? []) if (r.category === 'pairwise' && r.verdict !== 'skipped') pairwiseExecuted[r.operationId] = (pairwiseExecuted[r.operationId] ?? 0) + 1;
  const context = {
    ...(collection === undefined ? {} : { specLabel: `${collection.title} v${collection.version}` }),
    ...(environment === undefined ? {} : { environmentLabel: environment.label, environmentMode: environment.mode }),
  };
  const aiMode = health.kind === 'ok' ? health.health.modes.ai : undefined;

  const importPanel = (
    <ImportPanel
      mode={state.importMode}
      url={state.importUrl}
      status={state.importStatus}
      onModeChange={(mode) => dispatch({ type: 'set-import-mode', mode })}
      onUrlChange={(url) => dispatch({ type: 'set-import-url', url })}
      onImportUrl={() => {
        if (state.importMode !== 'file') void runImport({ source: state.importMode, url: state.importUrl.trim() });
      }}
      onFile={(file) => void onFile(file)}
    />
  );

  const explorer =
    view === 'collections' || view === 'client' || view === 'designer' ? (
      <CollectionExplorer
        collections={state.collections}
        {...(collection === undefined ? {} : { collection })}
        {...(state.selectedOperationId === undefined ? {} : { selectedOperationId: state.selectedOperationId })}
        filter={state.filter}
        onFilterChange={(filter) => dispatch({ type: 'filter-changed', filter })}
        onOpen={(id) => void openCollection(id)}
        selectedOperationIds={state.operationSelection.ids}
        methodFilter={state.methodFilter}
        pruned={state.operationSelection.pruned}
        operationAuth={authById}
        onToggleOperations={(ids, selected) => dispatch({ type: 'operations-toggled', ids, selected })}
        onClearOperations={() => dispatch({ type: 'operation-selection-cleared' })}
        onToggleMethod={(method) => dispatch({ type: 'method-filter-toggled', method })}
        onSelect={(operationId) => {
          dispatch({ type: 'operation-selected', operationId });
          if (view === 'collections') navigate('client');
        }}
      />
    ) : undefined;

  function content() {
    switch (view) {
      case 'overview':
        return (
          <OverviewPanel
            {...(collection === undefined ? {} : { collection })}
            {...(aiMode === undefined ? {} : { aiMode })}
            aiStatus={state.ai.status}
            {...(designed === undefined ? {} : { designed })}
            run={state.run}
            importSlot={importPanel}
            importWarnings={state.importStatus.kind === 'ok' ? state.importStatus.warnings.length : 0}
            onNavigate={navigate}
          />
        );
      case 'collections':
        return (
          <>
            {importPanel}
            {collection !== undefined && <CollectionSummaryCard collection={collection} />}
          </>
        );
      case 'client':
        return (
          <div className="client-split">
            <RequestBuilder
              {...(operation === undefined ? {} : { operation })}
              {...(state.draft === undefined ? {} : { draft: state.draft })}
              {...(state.ui.requestTab === undefined ? {} : { requestTab: state.ui.requestTab })}
              environments={state.environments}
              credentials={state.credentials}
              sending={state.execution.kind === 'loading'}
              onRequestTabChange={(tab) => dispatch({ type: 'request-tab-changed', tab })}
              onDraftChange={(patch) => dispatch({ type: 'draft-changed', patch })}
              onParamChange={(location, name, value) => dispatch({ type: 'param-changed', location, name, value })}
              {...(authCheck === undefined ? {} : { authCheck })}
              onSend={() => void onSend()}
              onConfirmUnsafe={() => setConfirmingUnsafe(true)}
            />
            <ResponseViewer execution={state.execution} responseTab={state.ui.responseTab} onResponseTabChange={(tab) => dispatch({ type: 'response-tab-changed', tab })} />
          </div>
        );
      case 'designer':
        return (
          <TestDesignPanel
            {...(collection === undefined ? {} : { collection })}
            suite={state.suite}
            authOf={(operationId) => authById.get(operationId)}
            dispatch={dispatch}
            onGenerate={() => suite().openGeneration()}
            onAdd={() => suite().openAdd(state.selectedOperationId)}
            onRunSelected={() => void suite().preflightSelected()}
            onRunAllEligible={() => void suite().preflightAll()}
            generationSlot={
              generation.run.kind === 'ok' ? (
                <GenerationSummary response={generation.run.response} pairwiseExecuted={pairwiseExecuted} onGenerateRemaining={(ids) => suite().openGeneration(ids)} />
              ) : undefined
            }
            onView={(id) => suite().openCase(id, 'view')}
            onEdit={(id) => suite().openCase(id, 'edit')}
            onDuplicate={(id) => void suite().duplicate(id)}
            onDelete={setDeletingCaseId}
            onSelectOperations={() => document.querySelector<HTMLElement>('.explorer [aria-label^="Select all"]')?.focus()}
          />
        );
      case 'runner':
        return (
          <TestRunnerPanel
            {...(suiteEnvironment === undefined ? {} : { environment: suiteEnvironment })}
            selectedCount={state.suite.selectedCaseIds.length}
            eligibleCount={eligibleCaseIds(state.suite).length}
            includeIntentionalFailure={state.legacyDemo.includeIntentionalFailure}
            canRunDemo={operation !== undefined}
            running={state.run.kind === 'loading'}
            run={state.run}
            onToggleIntentionalFailure={() => dispatch({ type: 'intentional-failure-toggled' })}
            onRunSelected={() => void suite().preflightSelected()}
            onRunAllEligible={() => void suite().preflightAll()}
            onRunDemo={() => void suite().runLegacyDemo()}
            onViewReports={() => navigate('reports')}
          />
        );
      case 'reports':
        return (
          <>
            <RunHistory runs={state.runs} onOpen={(id) => void onOpenRun(id)} />
            <RunSummaryPanel
              run={state.run}
              resultFilter={state.ui.resultFilter}
              onResultFilterChange={(filter) => dispatch({ type: 'result-filter-changed', filter })}
              groupBy={state.ui.reportGroupBy}
              onGroupByChange={(groupBy) => dispatch({ type: 'report-group-changed', groupBy })}
            />
          </>
        );
      case 'export':
        return <ExportView selectedCount={state.suite.selectedCaseIds.length} exporting={state.exportState.kind === 'loading'} exportState={state.exportState} onExport={() => void onExport()} />;
      case 'ai':
        return (
          <AiPanel
            status={state.ai.status}
            {...(operation === undefined ? {} : { operation })}
            {...(coverageRequest === undefined ? {} : { coverageRequest })}
            {...(lastRun === undefined ? {} : { runId: lastRun.id })}
            failedResults={lastRun?.results.filter((r) => r.verdict === 'failed' || r.verdict === 'error') ?? []}
            preview={state.ai.preview}
            assist={state.ai.assist}
            contextFrom={state.ai.contextFrom}
            acceptedIds={state.ai.adoptedProposalIds}
            pendingIds={adopting}
            canRequest={state.ai.preview.kind !== 'loading' && state.ai.assist.kind !== 'loading'}
            onPreview={(req) => void onAiPreview(req)}
            onAssist={(req) => void onAiAssist(req)}
            onAccept={(proposalId) => void onAdoptProposal(proposalId)}
          />
        );
      case 'security':
        return (
          <SecurityPanel
            environments={state.environments}
            credentials={state.credentials}
            health={health}
            authSlot={
              <AuthManagerPanel
                profiles={state.auth.profiles}
                statuses={state.auth.statuses}
                selectedProfileId={state.auth.selectedProfileId}
                environments={state.environments}
                {...(operationSummary === undefined ? {} : { operationSummary })}
                now={authNow}
                pending={state.auth.pending}
                {...(state.auth.error === undefined ? {} : { error: state.auth.error })}
                {...(state.auth.lastDisconnect === undefined ? {} : { lastDisconnect: state.auth.lastDisconnect })}
                onSelectProfile={(profileId) => dispatch({ type: 'auth-profile-selected', profileId })}
                onAuthenticate={(profileId) => void onAuthenticate(profileId)}
                onDisconnect={(profileId) => void onDisconnect(profileId)}
              />
            }
          />
        );
    }
  }

  return (
    <AppShell health={health} view={view} onNavigate={navigate} context={context} {...(explorer === undefined ? {} : { explorer })}>
      {/* These views have the explorer, which can open a collection, but no import panel to report a failure. */}
      {(view === 'client' || view === 'designer') && state.importStatus.kind === 'error' && (
        <div className="error" role="alert">
          <strong>{state.importStatus.error.code}</strong>: {state.importStatus.error.message}
        </div>
      )}
      {content()}
      {collection !== undefined && (
        <GenerationDialog
          open={generation.open}
          collection={collection}
          environmentLabel={suiteEnvironment?.label ?? state.workEnvironmentId}
          selectedCount={state.operationSelection.collectionId === collection.id ? state.operationSelection.ids.length : 0}
          {...(generation.remaining === undefined ? {} : { remaining: generation.remaining })}
          form={generation.form}
          run={generation.run}
          onChange={(patch) => dispatch({ type: 'generation-form-changed', patch })}
          onGenerate={() => void suite().generate()}
          onClose={() => dispatch({ type: 'generation-dialog-toggled', open: false })}
        />
      )}
      <PreflightDialogView
        preflight={state.suite.preflight}
        {...(state.auth.statuses[state.auth.selectedProfileId] === undefined ? {} : { authStatus: state.auth.statuses[state.auth.selectedProfileId] })}
        environmentId={state.workEnvironmentId}
        {...(state.auth.selectedProfileId === '' ? {} : { profileId: state.auth.selectedProfileId })}
        running={state.run.kind === 'loading'}
        onToggleConfirm={(refKey, confirmed) => dispatch({ type: 'state-change-confirmed', refKey, confirmed })}
        onConfirmAll={(confirmed) => dispatch({ type: 'state-change-confirm-all', confirmed })}
        onRun={() => void suite().runBatch()}
        onClose={() => suite().closePreflight()}
      />
      {collection !== undefined && state.suite.caseForm !== undefined && (
        <TestCaseForm
          form={state.suite.caseForm}
          collection={collection}
          profiles={state.auth.profiles}
          authStatus={state.auth.statuses[state.suite.caseForm.values.credentialRef]}
          onChange={(patch) => suite().change(patch)}
          onValidate={() => void suite().check()}
          onSave={() => void suite().save()}
          onCancel={() => suite().closeForm()}
          onApprove={() => void suite().approve()}
          onReset={() => void suite().resetToGenerated()}
          onDuplicate={() => state.suite.caseForm?.caseId !== undefined && void suite().duplicate(state.suite.caseForm.caseId)}
          onDelete={() => setDeletingCaseId(state.suite.caseForm?.caseId)}
          onReload={() => void suite().reloadCase()}
        />
      )}
      {deletingCase !== undefined && (
        <DeleteDefinitionConfirm
          open
          name={deletingCase.name}
          revision={deletingCase.revision}
          method={collection?.operations.find((o) => o.id === deletingCase.operationId)?.method}
          onCancel={() => setDeletingCaseId(undefined)}
          onConfirm={() => {
            setDeletingCaseId(undefined);
            void suite().remove(deletingCase.id);
          }}
        />
      )}
      {operation !== undefined && state.draft !== undefined && (
        <Dialog
          open={confirmingUnsafe}
          title="Confirm state-changing request"
          variant="modal"
          tone="danger"
          onClose={() => setConfirmingUnsafe(false)}
          footer={
            <>
              <button type="button" onClick={() => setConfirmingUnsafe(false)}>
                Cancel
              </button>
              <button
                type="button"
                onClick={() => {
                  setConfirmingUnsafe(false);
                  void onSend(true);
                }}
              >
                Send state-changing request
              </button>
            </>
          }
        >
          <p>
            {`Send ${operation.method} ${operation.path.replace(/\{([^}]+)\}/g, (token, name: string) => state.draft?.pathParams[name] || token)} to ${state.draft.environmentId}${environment?.verification === 'synthetic-fallback' ? ' (FALLBACK)' : ''} with profile ${state.draft.credentialRef === '' ? 'none' : state.draft.credentialRef}? This changes server state.`}
          </p>
        </Dialog>
      )}
    </AppShell>
  );
}
