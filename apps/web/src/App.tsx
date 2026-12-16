import type { AiAssistRequest } from '@studio/contracts';
import { useCallback, useEffect, useReducer, useRef, useState } from 'react';
import { fetchHealth, type HealthState } from './api/health-client.js';
import {
  executeRequest,
  exportPlaywright,
  generateTests,
  getAiStatus,
  getCollection,
  importSpec,
  listCollections,
  listCredentials,
  listEnvironments,
  previewAiContext,
  requestAiAssist,
  runTests,
} from './api/studio-client.js';
import { AiPanel } from './components/AiPanel.js';
import { AppShell } from './components/AppShell.js';
import { CollectionExplorer } from './components/CollectionExplorer.js';
import { ExportPanel } from './components/ExportPanel.js';
import { ImportPanel, MAX_UPLOAD_BYTES } from './components/ImportPanel.js';
import { RequestBuilder } from './components/RequestBuilder.js';
import { ResponseViewer } from './components/ResponseViewer.js';
import { RunSummaryPanel } from './components/RunSummaryPanel.js';
import { TestDesignPanel } from './components/TestDesignPanel.js';
import { initialStudioState, selectedOperation, studioReducer, toExecuteRequest, toExportRequest, toGenerateRequest, toRunRequest } from './state/studio-state.js';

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
    void getAiStatus().then((r) => dispatch(r.ok ? { type: 'ai-status-loaded', status: r.data } : { type: 'ai-status-failed', error: r.error }));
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

  return (
    <AppShell
      health={health}
      aiPanel={
        <AiPanel
          status={state.ai.status}
          {...(operation === undefined ? {} : { operation })}
          {...(coverageRequest === undefined ? {} : { coverageRequest })}
          {...(lastRun === undefined ? {} : { runId: lastRun.id })}
          failedResults={lastRun?.results.filter((r) => r.verdict === 'failed' || r.verdict === 'error') ?? []}
          preview={state.ai.preview}
          assist={state.ai.assist}
          contextFrom={state.ai.contextFrom}
          acceptedIds={state.ai.acceptedProposals.map((p) => p.id)}
          canRequest={state.ai.preview.kind !== 'loading' && state.ai.assist.kind !== 'loading'}
          onPreview={(req) => void onAiPreview(req)}
          onAssist={(req) => void onAiAssist(req)}
          onAccept={(caseId) => dispatch({ type: 'ai-proposal-accepted', caseId })}
        />
      }
      runSummary={<RunSummaryPanel run={state.run} />}
      exportPanel={<ExportPanel exportState={state.exportState} />}
      testDesign={
        <TestDesignPanel
          {...(operation === undefined ? {} : { operation })}
          acceptedProposals={state.ai.acceptedProposals}
          categories={state.designCategories}
          canGenerate={generateRequest !== undefined}
          design={state.design}
          onToggleCategory={(category) => dispatch({ type: 'design-category-toggled', category })}
          onGenerate={() => void onGenerate()}
          selectedCaseIds={state.selectedCaseIds}
          reviewedCaseIds={state.reviewedCaseIds}
          includeIntentionalFailure={state.includeIntentionalFailure}
          canRun={runRequest !== undefined}
          running={state.run.kind === 'loading'}
          canExport={exportRequest !== undefined}
          exporting={state.exportState.kind === 'loading'}
          onToggleCase={(caseId) => dispatch({ type: 'case-toggled', caseId })}
          onMarkReviewed={(caseId) => dispatch({ type: 'case-reviewed', caseId })}
          onToggleIntentionalFailure={() => dispatch({ type: 'intentional-failure-toggled' })}
          onRun={() => void onRun()}
          onExport={() => void onExport()}
        />
      }
      importPanel={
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
      }
      explorer={
        <CollectionExplorer
          collections={state.collections}
          {...(state.activeCollection === undefined ? {} : { collection: state.activeCollection })}
          {...(state.selectedOperationId === undefined ? {} : { selectedOperationId: state.selectedOperationId })}
          filter={state.filter}
          onFilterChange={(filter) => dispatch({ type: 'filter-changed', filter })}
          onOpen={(id) => void openCollection(id)}
          onSelect={(operationId) => dispatch({ type: 'operation-selected', operationId })}
        />
      }
      workspace={
        <>
          <RequestBuilder
            {...(operation === undefined ? {} : { operation })}
            {...(state.draft === undefined ? {} : { draft: state.draft })}
            environments={state.environments}
            credentials={state.credentials}
            sending={state.execution.kind === 'loading'}
            onDraftChange={(patch) => dispatch({ type: 'draft-changed', patch })}
            onParamChange={(location, name, value) => dispatch({ type: 'param-changed', location, name, value })}
            onSend={() => void onSend()}
          />
          <ResponseViewer execution={state.execution} />
        </>
      }
    />
  );
}
