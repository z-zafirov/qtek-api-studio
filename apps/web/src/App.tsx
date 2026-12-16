import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { fetchHealth, type HealthState } from './api/health-client.js';
import {
  executeRequest,
  exportPlaywright,
  generateTests,
  getCollection,
  importSpec,
  listCollections,
  listCredentials,
  listEnvironments,
  runTests,
} from './api/studio-client.js';
import { AiAssistantCard } from './components/AiAssistantCard.js';
import { AppShell } from './components/AppShell.js';
import { CollectionExplorer } from './components/CollectionExplorer.js';
import { CollectionSummaryCard } from './components/CollectionSummaryCard.js';
import { ExportView } from './components/ExportView.js';
import { ImportPanel, MAX_UPLOAD_BYTES } from './components/ImportPanel.js';
import { OverviewPanel } from './components/OverviewPanel.js';
import { RequestBuilder } from './components/RequestBuilder.js';
import { ResponseViewer } from './components/ResponseViewer.js';
import { RunSummaryPanel } from './components/RunSummaryPanel.js';
import { SecurityPanel } from './components/SecurityPanel.js';
import { TestDesignPanel } from './components/TestDesignPanel.js';
import { TestRunnerPanel } from './components/TestRunnerPanel.js';
import { activeEnvironment, countExecuted, initialStudioState, selectedOperation, studioReducer, toExecuteRequest, toExportRequest, toGenerateRequest, toRunRequest, type StudioView } from './state/studio-state.js';

export function App() {
  const [health, setHealth] = useState<HealthState | { kind: 'loading' }>({ kind: 'loading' });
  const [state, dispatch] = useReducer(studioReducer, initialStudioState);
  const tokens = useRef(0);
  const nextToken = (): number => (tokens.current += 1);

  const openCollection = useCallback(async (id: string): Promise<void> => {
    const token = (tokens.current += 1);
    dispatch({ type: 'collection-open-started', token });
    const opened = await getCollection(id);
    if (opened.ok) dispatch({ type: 'collection-opened', token, collection: opened.data });
    else dispatch({ type: 'import-failed', token, error: opened.error });
  }, []);

  useEffect(() => {
    void fetchHealth().then(setHealth);
    void listEnvironments().then((r) => r.ok && dispatch({ type: 'environments-loaded', environments: r.data }));
    void listCredentials().then((r) => r.ok && dispatch({ type: 'credentials-loaded', credentials: r.data }));
    void listCollections().then(async (r) => {
      if (!r.ok) return;
      dispatch({ type: 'collections-loaded', collections: r.data });
      const first = r.data[0];
      if (first === undefined) return;
      await openCollection(first.id);
    });
  }, [openCollection]);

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

  async function onSend(): Promise<void> {
    if (state.activeCollection === undefined || operation === undefined || state.draft === undefined) return;
    const token = nextToken();
    dispatch({ type: 'execute-started', token });
    const r = await executeRequest(toExecuteRequest(state.draft, state.activeCollection.id, operation.id));
    if (r.ok) dispatch({ type: 'execute-succeeded', token, result: r.data });
    else dispatch({ type: 'execute-failed', token, error: r.error });
  }

  const generateRequest = toGenerateRequest(state);

  async function onGenerate(): Promise<void> {
    if (generateRequest === undefined) return;
    const token = nextToken();
    dispatch({ type: 'design-started', token });
    const r = await generateTests(generateRequest);
    if (r.ok) dispatch({ type: 'design-succeeded', token, response: r.data });
    else dispatch({ type: 'design-failed', token, error: r.error });
  }

  const runRequest = toRunRequest(state);

  async function onRun(): Promise<void> {
    if (runRequest === undefined) return;
    const token = nextToken();
    dispatch({ type: 'run-started', token });
    const r = await runTests(runRequest);
    if (r.ok) dispatch({ type: 'run-succeeded', token, run: r.data });
    else dispatch({ type: 'run-failed', token, error: r.error });
  }

  const exportRequest = toExportRequest(state);

  async function onExport(): Promise<void> {
    if (exportRequest === undefined) return;
    const token = nextToken();
    dispatch({ type: 'export-started', token });
    const r = await exportPlaywright(exportRequest);
    if (r.ok) dispatch({ type: 'export-succeeded', token, response: r.data });
    else dispatch({ type: 'export-failed', token, error: r.error });
  }

  const { view } = state.ui;
  const navigate = (to: StudioView): void => dispatch({ type: 'view-changed', view: to });
  const environment = activeEnvironment(state);
  const collection = state.activeCollection;
  const context = {
    ...(collection === undefined ? {} : { specLabel: `${collection.title} v${collection.version}` }),
    ...(environment === undefined ? {} : { environmentLabel: environment.label, environmentMode: environment.mode }),
  };
  const aiMode = health.kind === 'ok' ? health.health.modes.ai : undefined;
  const pairwiseExecuted = state.design.kind === 'result' ? countExecuted(state.run, 'pairwise', state.design.response.operationId) : undefined;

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
              onSend={() => void onSend()}
            />
            <ResponseViewer execution={state.execution} responseTab={state.ui.responseTab} onResponseTabChange={(tab) => dispatch({ type: 'response-tab-changed', tab })} />
          </div>
        );
      case 'designer':
        return (
          <TestDesignPanel
            {...(operation === undefined ? {} : { operation })}
            {...(pairwiseExecuted === undefined ? {} : { pairwiseExecuted })}
            categories={state.designCategories}
            canGenerate={generateRequest !== undefined}
            design={state.design}
            onToggleCategory={(category) => dispatch({ type: 'design-category-toggled', category })}
            onGenerate={() => void onGenerate()}
            selectedCaseIds={state.selectedCaseIds}
            reviewedCaseIds={state.reviewedCaseIds}
            onToggleCase={(caseId) => dispatch({ type: 'case-toggled', caseId })}
            onMarkReviewed={(caseId) => dispatch({ type: 'case-reviewed', caseId })}
          />
        );
      case 'runner':
        return (
          <TestRunnerPanel
            {...(environment === undefined ? {} : { environment })}
            selectedCount={state.selectedCaseIds.length}
            hasDesign={state.design.kind === 'result'}
            includeIntentionalFailure={state.includeIntentionalFailure}
            canRun={runRequest !== undefined}
            running={state.run.kind === 'loading'}
            run={state.run}
            onToggleIntentionalFailure={() => dispatch({ type: 'intentional-failure-toggled' })}
            onRun={() => void onRun()}
            onViewReports={() => navigate('reports')}
          />
        );
      case 'reports':
        return <RunSummaryPanel run={state.run} resultFilter={state.ui.resultFilter} onResultFilterChange={(filter) => dispatch({ type: 'result-filter-changed', filter })} />;
      case 'export':
        return <ExportView canExport={exportRequest !== undefined} exporting={state.exportState.kind === 'loading'} exportState={state.exportState} onExport={() => void onExport()} />;
      case 'ai':
        return <AiAssistantCard {...(aiMode === undefined ? {} : { aiMode })} />;
      case 'security':
        return <SecurityPanel environments={state.environments} credentials={state.credentials} health={health} />;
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
    </AppShell>
  );
}
