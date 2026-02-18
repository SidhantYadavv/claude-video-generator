import React, { useEffect, useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { useAuth } from '@clerk/clerk-react';
import {
    createWorkflow,
    createWorkflowVersion,
    fetchWorkflow,
    fetchWorkflowRun,
    fetchWorkflowRuns,
    fetchWorkflows,
    publishWorkflow,
    retryWorkflowRun,
    runWorkflow,
} from '../services/api';

const defaultGraphTemplate = {
    nodes: [
        {
            id: 'input',
            type: 'input',
            name: 'Workflow Input',
            config: {},
        },
        {
            id: 'prompt',
            type: 'template',
            name: 'Prompt Template',
            config: {
                template: 'Create a short cinematic ad for {{input.topic}} with tone {{input.tone}}.',
            },
        },
        {
            id: 'clip',
            type: 'video_generate',
            name: 'Generate Clip',
            config: {
                promptTemplate: '{{nodes.prompt.text}}',
                durationSeconds: 4,
                ratio: '16:9',
                resolution: '1080p',
                intentHint: 'auto',
            },
        },
    ],
    edges: [
        { id: 'e-input-prompt', from: 'input', to: 'prompt' },
        { id: 'e-prompt-clip', from: 'prompt', to: 'clip' },
    ],
    meta: {
        outputNodeId: 'clip',
    },
};

const defaultInputTemplate = {
    topic: 'a minimalist coffee brand launch',
    tone: 'premium and clean',
};

const safeParseJson = (text, fallback = {}) => {
    try {
        return JSON.parse(String(text || ''));
    } catch {
        return fallback;
    }
};

const formatDateTime = (value) => {
    if (!value) return '-';
    const parsed = new Date(value);
    if (Number.isNaN(parsed.getTime())) return '-';
    return parsed.toLocaleString();
};

function WorkflowBuilderPage() {
    const { getToken } = useAuth();
    const [activeTab, setActiveTab] = useState('editor');
    const [workflows, setWorkflows] = useState([]);
    const [selectedWorkflowId, setSelectedWorkflowId] = useState('');
    const [selectedWorkflow, setSelectedWorkflow] = useState(null);
    const [runs, setRuns] = useState([]);
    const [selectedRunId, setSelectedRunId] = useState('');
    const [selectedRun, setSelectedRun] = useState(null);

    const [workflowName, setWorkflowName] = useState('Workflow Demo');
    const [workflowDescription, setWorkflowDescription] = useState('Basic prompt-to-video workflow');
    const [graphText, setGraphText] = useState(JSON.stringify(defaultGraphTemplate, null, 2));
    const [inputText, setInputText] = useState(JSON.stringify(defaultInputTemplate, null, 2));
    const [statusMessage, setStatusMessage] = useState('');
    const [isBusy, setIsBusy] = useState(false);

    const selectedVersionId = selectedWorkflow?.current_version_id || '';

    const runStats = useMemo(() => {
        const total = runs.length;
        const succeeded = runs.filter((item) => item.status === 'succeeded').length;
        const failed = runs.filter((item) => item.status === 'failed').length;
        const running = runs.filter((item) => item.status === 'running' || item.status === 'queued').length;
        const successRate = total > 0 ? Math.round((succeeded / total) * 100) : 0;
        return { total, succeeded, failed, running, successRate };
    }, [runs]);

    const loadWorkflows = async () => {
        try {
            const payload = await fetchWorkflows({ getToken });
            const next = Array.isArray(payload?.workflows) ? payload.workflows : [];
            setWorkflows(next);
            if (!selectedWorkflowId && next.length > 0) {
                setSelectedWorkflowId(String(next[0].id));
            }
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to load workflows');
        }
    };

    const loadWorkflowDetail = async (workflowId) => {
        if (!workflowId) return;
        try {
            const payload = await fetchWorkflow({ workflowId, getToken });
            const workflow = payload?.workflow || null;
            setSelectedWorkflow(workflow);
            if (workflow?.current_graph_json) {
                setGraphText(JSON.stringify(workflow.current_graph_json, null, 2));
            }
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to load workflow detail');
        }
    };

    const loadRuns = async (workflowId) => {
        if (!workflowId) return;
        try {
            const payload = await fetchWorkflowRuns({ workflowId, limit: 80, getToken });
            const nextRuns = Array.isArray(payload?.runs) ? payload.runs : [];
            setRuns(nextRuns);
            if (!selectedRunId && nextRuns.length > 0) {
                setSelectedRunId(String(nextRuns[0].id));
            }
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to load workflow runs');
        }
    };

    const loadRunDetail = async (runId) => {
        if (!runId) return;
        try {
            const payload = await fetchWorkflowRun({ runId, getToken });
            setSelectedRun(payload?.run || null);
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to load run detail');
        }
    };

    useEffect(() => {
        loadWorkflows();
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, []);

    useEffect(() => {
        if (!selectedWorkflowId) return;
        loadWorkflowDetail(selectedWorkflowId);
        loadRuns(selectedWorkflowId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedWorkflowId]);

    useEffect(() => {
        if (!selectedRunId) return;
        loadRunDetail(selectedRunId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedRunId]);

    useEffect(() => {
        if (!selectedRunId || !selectedRun) return undefined;
        if (!['queued', 'running'].includes(String(selectedRun.status || ''))) return undefined;
        const intervalId = setInterval(() => {
            loadRunDetail(selectedRunId);
            if (selectedWorkflowId) {
                loadRuns(selectedWorkflowId);
            }
        }, 2500);
        return () => clearInterval(intervalId);
        // eslint-disable-next-line react-hooks/exhaustive-deps
    }, [selectedRunId, selectedRun?.status, selectedWorkflowId]);

    const handleCreateWorkflow = async () => {
        setIsBusy(true);
        try {
            const graph = safeParseJson(graphText, null);
            if (!graph || !Array.isArray(graph.nodes)) {
                setStatusMessage('Graph JSON must include a nodes array.');
                return;
            }
            const payload = await createWorkflow({
                name: workflowName,
                description: workflowDescription,
                graph,
                getToken,
            });
            const workflowId = String(payload?.workflow?.id || '');
            if (workflowId) {
                setStatusMessage(`Workflow created: ${workflowId}`);
                await loadWorkflows();
                setSelectedWorkflowId(workflowId);
            } else {
                setStatusMessage('Workflow created, but no id returned.');
            }
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to create workflow');
        } finally {
            setIsBusy(false);
        }
    };

    const handleSaveVersion = async (publish = false) => {
        if (!selectedWorkflowId) {
            setStatusMessage('Select or create a workflow first.');
            return;
        }
        setIsBusy(true);
        try {
            const graph = safeParseJson(graphText, null);
            if (!graph || !Array.isArray(graph.nodes)) {
                setStatusMessage('Graph JSON must include a nodes array.');
                return;
            }
            await createWorkflowVersion({
                workflowId: selectedWorkflowId,
                graph,
                publish,
                getToken,
            });
            setStatusMessage(publish ? 'Created and published a new version.' : 'New version created.');
            await loadWorkflowDetail(selectedWorkflowId);
            await loadWorkflows();
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to create workflow version');
        } finally {
            setIsBusy(false);
        }
    };

    const handlePublishVersion = async (versionId) => {
        if (!selectedWorkflowId || !versionId) {
            setStatusMessage('Select a workflow version to publish.');
            return;
        }
        setIsBusy(true);
        try {
            await publishWorkflow({
                workflowId: selectedWorkflowId,
                versionId,
                getToken,
            });
            setStatusMessage(`Published version ${versionId}`);
            await loadWorkflowDetail(selectedWorkflowId);
            await loadWorkflows();
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to publish version');
        } finally {
            setIsBusy(false);
        }
    };

    const handleRunWorkflow = async () => {
        if (!selectedWorkflowId) {
            setStatusMessage('Select a workflow first.');
            return;
        }
        setIsBusy(true);
        try {
            const input = safeParseJson(inputText, null);
            if (!input || typeof input !== 'object') {
                setStatusMessage('Input JSON must be a valid object.');
                return;
            }
            const payload = await runWorkflow({
                workflowId: selectedWorkflowId,
                workflowVersionId: selectedVersionId || undefined,
                input,
                getToken,
            });
            const runId = String(payload?.run?.id || '');
            setStatusMessage(`Workflow run started: ${runId}`);
            setActiveTab('executions');
            await loadRuns(selectedWorkflowId);
            if (runId) {
                setSelectedRunId(runId);
            }
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to start workflow run');
        } finally {
            setIsBusy(false);
        }
    };

    const handleRetryRun = async () => {
        if (!selectedRunId) {
            setStatusMessage('Select a run to retry.');
            return;
        }
        setIsBusy(true);
        try {
            const payload = await retryWorkflowRun({
                runId: selectedRunId,
                getToken,
            });
            const nextRunId = String(payload?.run?.id || '');
            setStatusMessage(`Retry run created: ${nextRunId}`);
            if (selectedWorkflowId) {
                await loadRuns(selectedWorkflowId);
            }
            if (nextRunId) {
                setSelectedRunId(nextRunId);
            }
        } catch (error) {
            setStatusMessage(error?.message || 'Failed to retry workflow run');
        } finally {
            setIsBusy(false);
        }
    };

    return (
        <div className="min-h-screen bg-brand-dark text-white">
            <div className="max-w-7xl mx-auto px-4 py-6 md:py-8">
                <div className="flex flex-wrap items-center justify-between gap-3 mb-6">
                    <div>
                        <h1 className="text-2xl md:text-3xl font-semibold">Workflow Builder</h1>
                        <p className="text-sm text-gray-400 mt-1">Design and run multi-step agent workflows.</p>
                    </div>
                    <div className="flex items-center gap-2">
                        <Link
                            to="/create"
                            className="px-3 py-2 rounded-lg border border-white/20 text-sm hover:bg-white/10 transition"
                        >
                            Back To Studio
                        </Link>
                    </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-4">
                    <aside className="bg-white/5 border border-white/10 rounded-xl p-3 h-fit">
                        <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Workflows</p>
                        <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                            {workflows.map((workflow) => {
                                const isSelected = String(workflow.id) === String(selectedWorkflowId);
                                return (
                                    <button
                                        key={workflow.id}
                                        onClick={() => setSelectedWorkflowId(String(workflow.id))}
                                        className={`w-full text-left rounded-lg px-3 py-2 border transition ${isSelected
                                            ? 'bg-cyan-600/20 border-cyan-400/40'
                                            : 'bg-white/5 border-white/10 hover:bg-white/10'
                                            }`}
                                    >
                                        <div className="text-sm font-medium">{workflow.name}</div>
                                        <div className="text-xs text-gray-400 mt-1">
                                            v{workflow.current_version_number || '-'} • {workflow.status}
                                        </div>
                                    </button>
                                );
                            })}
                            {workflows.length === 0 && (
                                <div className="text-xs text-gray-400">No workflows yet.</div>
                            )}
                        </div>
                    </aside>

                    <main className="bg-white/5 border border-white/10 rounded-xl p-4 md:p-5">
                        <div className="flex flex-wrap items-center gap-2 mb-4">
                            {['editor', 'executions', 'evaluations'].map((tab) => (
                                <button
                                    key={tab}
                                    onClick={() => setActiveTab(tab)}
                                    className={`px-3 py-1.5 rounded-lg text-sm border capitalize transition ${activeTab === tab
                                        ? 'bg-cyan-600/20 border-cyan-400/40'
                                        : 'bg-white/5 border-white/15 hover:bg-white/10'
                                        }`}
                                >
                                    {tab}
                                </button>
                            ))}
                        </div>

                        {statusMessage && (
                            <div className="mb-4 rounded-lg border border-cyan-400/20 bg-cyan-600/10 px-3 py-2 text-sm text-cyan-100">
                                {statusMessage}
                            </div>
                        )}

                        {activeTab === 'editor' && (
                            <div className="space-y-4">
                                <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                                    <input
                                        value={workflowName}
                                        onChange={(event) => setWorkflowName(event.target.value)}
                                        placeholder="Workflow name"
                                        className="w-full rounded-lg bg-black/30 border border-white/15 px-3 py-2 text-sm"
                                    />
                                    <input
                                        value={workflowDescription}
                                        onChange={(event) => setWorkflowDescription(event.target.value)}
                                        placeholder="Workflow description"
                                        className="w-full rounded-lg bg-black/30 border border-white/15 px-3 py-2 text-sm"
                                    />
                                </div>

                                <div className="flex flex-wrap gap-2">
                                    <button
                                        onClick={handleCreateWorkflow}
                                        disabled={isBusy}
                                        className="px-3 py-2 rounded-lg bg-cyan-600 text-sm font-medium disabled:opacity-50"
                                    >
                                        Create Workflow
                                    </button>
                                    <button
                                        onClick={() => handleSaveVersion(false)}
                                        disabled={isBusy || !selectedWorkflowId}
                                        className="px-3 py-2 rounded-lg bg-white/10 border border-white/15 text-sm disabled:opacity-50"
                                    >
                                        Save New Version
                                    </button>
                                    <button
                                        onClick={() => handleSaveVersion(true)}
                                        disabled={isBusy || !selectedWorkflowId}
                                        className="px-3 py-2 rounded-lg bg-emerald-600 text-sm font-medium disabled:opacity-50"
                                    >
                                        Save & Publish
                                    </button>
                                    <button
                                        onClick={handleRunWorkflow}
                                        disabled={isBusy || !selectedWorkflowId}
                                        className="px-3 py-2 rounded-lg bg-indigo-600 text-sm font-medium disabled:opacity-50"
                                    >
                                        Run Workflow
                                    </button>
                                </div>

                                <div className="grid grid-cols-1 xl:grid-cols-2 gap-4">
                                    <div>
                                        <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Graph JSON</p>
                                        <textarea
                                            value={graphText}
                                            onChange={(event) => setGraphText(event.target.value)}
                                            rows={22}
                                            className="w-full rounded-lg bg-black/40 border border-white/15 p-3 text-xs font-mono"
                                        />
                                    </div>
                                    <div className="space-y-4">
                                        <div>
                                            <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Run Input JSON</p>
                                            <textarea
                                                value={inputText}
                                                onChange={(event) => setInputText(event.target.value)}
                                                rows={8}
                                                className="w-full rounded-lg bg-black/40 border border-white/15 p-3 text-xs font-mono"
                                            />
                                        </div>
                                        <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                            <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Versions</p>
                                            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
                                                {Array.isArray(selectedWorkflow?.versions) && selectedWorkflow.versions.length > 0 ? (
                                                    selectedWorkflow.versions.map((version) => (
                                                        <div
                                                            key={version.id}
                                                            className="rounded-lg border border-white/10 bg-white/5 px-3 py-2"
                                                        >
                                                            <div className="flex items-center justify-between gap-2">
                                                                <div className="text-sm">
                                                                    v{version.version_number}
                                                                    {version.is_published ? ' (Published)' : ''}
                                                                </div>
                                                                <button
                                                                    onClick={() => handlePublishVersion(version.id)}
                                                                    disabled={Boolean(version.is_published) || isBusy}
                                                                    className="text-xs px-2 py-1 rounded border border-white/20 disabled:opacity-50"
                                                                >
                                                                    Publish
                                                                </button>
                                                            </div>
                                                            <div className="text-xs text-gray-400 mt-1">{formatDateTime(version.created_at)}</div>
                                                        </div>
                                                    ))
                                                ) : (
                                                    <p className="text-xs text-gray-400">No versions available.</p>
                                                )}
                                            </div>
                                        </div>
                                    </div>
                                </div>
                            </div>
                        )}

                        {activeTab === 'executions' && (
                            <div className="grid grid-cols-1 xl:grid-cols-[300px_1fr] gap-4">
                                <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                    <div className="flex items-center justify-between mb-2">
                                        <p className="text-xs uppercase tracking-wide text-gray-400">Runs</p>
                                        <button
                                            onClick={() => selectedWorkflowId && loadRuns(selectedWorkflowId)}
                                            className="text-xs px-2 py-1 rounded border border-white/20"
                                        >
                                            Refresh
                                        </button>
                                    </div>
                                    <div className="space-y-2 max-h-[70vh] overflow-y-auto pr-1">
                                        {runs.map((run) => {
                                            const isSelected = String(run.id) === String(selectedRunId);
                                            return (
                                                <button
                                                    key={run.id}
                                                    onClick={() => setSelectedRunId(String(run.id))}
                                                    className={`w-full text-left rounded-lg px-3 py-2 border transition ${isSelected
                                                        ? 'bg-cyan-600/20 border-cyan-400/40'
                                                        : 'bg-white/5 border-white/10 hover:bg-white/10'
                                                        }`}
                                                >
                                                    <div className="text-xs text-gray-300">{String(run.id).slice(0, 8)}...</div>
                                                    <div className="text-sm font-medium mt-1">{run.status}</div>
                                                    <div className="text-[11px] text-gray-400 mt-1">{formatDateTime(run.created_at)}</div>
                                                </button>
                                            );
                                        })}
                                        {runs.length === 0 && <p className="text-xs text-gray-400">No runs yet.</p>}
                                    </div>
                                </div>

                                <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                    <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
                                        <p className="text-sm font-semibold">Run Detail</p>
                                        <button
                                            onClick={handleRetryRun}
                                            disabled={!selectedRunId || isBusy}
                                            className="text-xs px-2 py-1 rounded border border-white/20 disabled:opacity-50"
                                        >
                                            Retry Failed
                                        </button>
                                    </div>
                                    {!selectedRun && <p className="text-sm text-gray-400">Select a run to inspect.</p>}
                                    {selectedRun && (
                                        <div className="space-y-3">
                                            <div className="grid grid-cols-1 md:grid-cols-3 gap-2 text-xs">
                                                <div className="rounded bg-white/5 border border-white/10 p-2">
                                                    <div className="text-gray-400">Status</div>
                                                    <div className="text-sm mt-1">{selectedRun.status}</div>
                                                </div>
                                                <div className="rounded bg-white/5 border border-white/10 p-2">
                                                    <div className="text-gray-400">Started</div>
                                                    <div className="text-sm mt-1">{formatDateTime(selectedRun.started_at)}</div>
                                                </div>
                                                <div className="rounded bg-white/5 border border-white/10 p-2">
                                                    <div className="text-gray-400">Finished</div>
                                                    <div className="text-sm mt-1">{formatDateTime(selectedRun.finished_at)}</div>
                                                </div>
                                            </div>

                                            <div>
                                                <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Node Runs</p>
                                                <div className="space-y-2 max-h-72 overflow-y-auto pr-1">
                                                    {(Array.isArray(selectedRun.node_runs) ? selectedRun.node_runs : []).map((nodeRun) => (
                                                        <div key={nodeRun.id} className="rounded border border-white/10 bg-white/5 p-2">
                                                            <div className="flex items-center justify-between">
                                                                <span className="text-sm">{nodeRun.node_id} ({nodeRun.node_type})</span>
                                                                <span className="text-xs">{nodeRun.status}</span>
                                                            </div>
                                                            <div className="text-[11px] text-gray-400 mt-1">
                                                                Started: {formatDateTime(nodeRun.started_at)} • Finished: {formatDateTime(nodeRun.finished_at)}
                                                            </div>
                                                            {nodeRun.error_json && (
                                                                <pre className="mt-2 text-[11px] bg-black/40 border border-red-400/20 text-red-200 rounded p-2 overflow-auto">
                                                                    {JSON.stringify(nodeRun.error_json, null, 2)}
                                                                </pre>
                                                            )}
                                                        </div>
                                                    ))}
                                                    {(!Array.isArray(selectedRun.node_runs) || selectedRun.node_runs.length === 0) && (
                                                        <p className="text-xs text-gray-400">No node events yet.</p>
                                                    )}
                                                </div>
                                            </div>

                                            <div>
                                                <p className="text-xs uppercase tracking-wide text-gray-400 mb-2">Run Output</p>
                                                <pre className="text-[11px] bg-black/40 border border-white/10 rounded p-2 max-h-72 overflow-auto">
                                                    {JSON.stringify(selectedRun.output_json || {}, null, 2)}
                                                </pre>
                                            </div>
                                        </div>
                                    )}
                                </div>
                            </div>
                        )}

                        {activeTab === 'evaluations' && (
                            <div className="space-y-4">
                                <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
                                    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                        <p className="text-xs text-gray-400">Total Runs</p>
                                        <p className="text-2xl mt-1">{runStats.total}</p>
                                    </div>
                                    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                        <p className="text-xs text-gray-400">Success Rate</p>
                                        <p className="text-2xl mt-1">{runStats.successRate}%</p>
                                    </div>
                                    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                        <p className="text-xs text-gray-400">Succeeded</p>
                                        <p className="text-2xl mt-1 text-emerald-300">{runStats.succeeded}</p>
                                    </div>
                                    <div className="rounded-lg border border-white/10 bg-black/20 p-3">
                                        <p className="text-xs text-gray-400">Failed/Running</p>
                                        <p className="text-2xl mt-1 text-amber-300">{runStats.failed + runStats.running}</p>
                                    </div>
                                </div>
                                <div className="rounded-lg border border-white/10 bg-black/20 p-4">
                                    <p className="text-sm text-gray-300">
                                        v1 evaluations are run-level only. Node-level aggregate metrics can be added next.
                                    </p>
                                </div>
                            </div>
                        )}
                    </main>
                </div>
            </div>
        </div>
    );
}

export default WorkflowBuilderPage;
