import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import {
  Activity, ArrowDownRight, ArrowRight, Bot, Check, ChevronDown, ChevronRight,
  CircleHelp, Command, Cpu, Database, Eye, EyeOff, FileCode2, FilePlus2, Folder, FolderKanban, FolderOpen,
  KeyRound, LayoutDashboard, LockKeyhole, Menu, MessageSquareText, Monitor,
  MoreHorizontal, Network, Package, Plug, Plus, RefreshCw, Save, Search, Send, Settings2,
  ShieldCheck, Sparkles, Sun, Trash2, Workflow, X, Power, Wrench, FileJson, AlertTriangle,
  Terminal as TerminalIcon, Play, Clock3, Code2, ChevronLeft, RotateCcw, ClipboardList,
} from 'lucide-react';

type NavId = 'chat' | 'overview' | 'workspace' | 'agents' | 'mcp' | 'skills' | 'extensions' | 'settings';
type RuntimeHealth = {
  status: string;
  appVersion: string;
  nodeVersion: string;
  uptimeSeconds: number;
  database: { status: string; path: string; sizeBytes: number };
};
type SystemInfo = {
  appVersion: string;
  nodeVersion: string;
  platform: string;
  architecture: string;
  operatingSystem: string;
  dataDirectory: string;
  databasePath: string;
};
type AppSettings = {
  theme: 'dark' | 'light' | 'system';
  accentColor: string;
  reduceMotion: boolean;
  providerBaseUrl: string;
  defaultModel: string;
  workspaceRoot: string;
  activeProjectId: string;
};
type StoredMessage = { id: string; conversationId: string; role: 'system' | 'user' | 'assistant'; content: string; modelId: string; createdAt: string };
type Conversation = { id: string; title: string; modelId: string; mode?: string; contextSummary?: string; createdAt: string; updatedAt: string };
type ProviderModel = { id: string; ownedBy: string | null; created: number | null };
type RuntimeEvent = { id: number; type: string; summary: string; createdAt: string };
type McpServerItem = { id: string; name: string; command: string; args: string[]; cwd: string | null; envKeys: string[]; enabled: boolean; status: string; protocolVersion?: string | null; serverInfo?: { name?: string; version?: string } | null; lastError?: string | null };
type McpToolItem = { id: string; serverId: string; serverName: string; functionName: string; name: string; title: string | null; description: string; inputSchema: Record<string, unknown>; enabled: boolean; approvalRequired: boolean };
type McpEventItem = { id: number; serverId: string | null; type: string; summary: string; createdAt: string };
type McpPreview = { path: string; fileName: string; totalEntries: number; importableCount: number; secretsExcluded: boolean; servers: Array<{ name: string; command: string; args: string[]; cwd: string; envKeys: string[]; needsSecretSetup: boolean }> };
type McpApprovalPrompt = { approvalId: string; serverId: string; serverName: string; toolName: string; arguments: Record<string, unknown> };
type McpConfigFile = { path: string; created: boolean; content: string; serverCount: number };
type SkillItem = { id: string; name: string; description: string; compatibility: string; license: string; metadata: Record<string, string>; allowedTools: string; path: string; sourceType: 'folder' | 'zip' | 'git'; sourceRef: string; checksum: string; version: string; enabled: boolean; installedAt: string; updatedAt: string };
type SkillSourceCandidate = { id: string; relativePath: string; name: string; description: string; license: string; version: string; compatibility: string; error: string };
type SkillSourcePreview = { scanId: string; sourceType: 'folder' | 'zip' | 'git'; sourceRef: string; count: number; validCount: number; candidates: SkillSourceCandidate[] };
type PluginItem = { id: string; name: string; version: string; description: string; sourceType: 'folder' | 'zip' | 'git'; sourceRef: string; path: string; checksum: string; enabled: boolean; grantedPermissions: string[]; dependencyStatus?: { missingCommands: string[]; missingSkills: string[]; missingMcpServers: string[]; ready: boolean }; manifest: { permissions: string[]; contributions: { mcp: string[]; skills: string[]; scripts: string[]; assets: string[]; ui: string[] }; dependencies: { commands: string[]; skills: string[]; mcpServers: string[] } } };
type PluginCandidate = { id: string; relativePath: string; manifest: { id: string; name: string; version: string; description: string; permissions: string[]; contributions: { mcp: string[]; skills: string[]; scripts: string[]; assets: string[]; ui: string[] }; dependencies: { commands: string[]; skills: string[]; mcpServers: string[] } }; error: string; skillItems: Array<{ name: string; description: string; relativePath: string }>; mcpFiles: string[]; scriptFiles: string[]; assetFiles: string[]; uiFiles: string[] };
type PluginSourcePreview = { scanId: string; sourceType: 'folder' | 'zip' | 'git'; sourceRef: string; count: number; validCount: number; candidates: PluginCandidate[] };

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark', accentColor: '#a78bfa', reduceMotion: false,
  providerBaseUrl: 'https://relayrouter.io/v1', defaultModel: '', workspaceRoot: '', activeProjectId: '',
};

const navItems: Array<{ id: NavId; label: string; icon: typeof LayoutDashboard; group: string }> = [
  { id: 'chat', label: 'AI Chat', icon: MessageSquareText, group: 'WORKSPACE' },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'WORKSPACE' },
  { id: 'workspace', label: 'Workspace', icon: FolderKanban, group: 'WORKSPACE' },
  { id: 'agents', label: 'Agents', icon: Bot, group: 'BUILD' },
  { id: 'mcp', label: 'MCP servers', icon: Network, group: 'BUILD' },
  { id: 'skills', label: 'Skills library', icon: Sparkles, group: 'BUILD' },
  { id: 'extensions', label: 'Extensions', icon: Package, group: 'BUILD' },
  { id: 'settings', label: 'Settings', icon: Settings2, group: 'PREFERENCES' },
];

async function runtimeRequest<T>(method: string, params: Record<string, unknown> = {}): Promise<T> {
  return invoke<T>('runtime_request', { method, params });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}



export default function App() {
  const [activePage, setActivePage] = useState<NavId>('overview');
  const [providerConfigured, setProviderConfigured] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(false);
  const [runtimeState, setRuntimeState] = useState<'checking' | 'ready' | 'offline'>('checking');
  const [health, setHealth] = useState<RuntimeHealth | null>(null);
  const [systemInfo, setSystemInfo] = useState<SystemInfo | null>(null);
  const [settings, setSettings] = useState<AppSettings>(DEFAULT_SETTINGS);
  const [events, setEvents] = useState<RuntimeEvent[]>([]);
  const [busy, setBusy] = useState(false);
  const [toast, setToast] = useState('');
  const [lastChecked, setLastChecked] = useState<Date | null>(null);

  const refreshRuntime = useCallback(async () => {
    setBusy(true);
    try {
      const [nextHealth, nextSettings, nextInfo, nextEvents, nextCredentialStatus] = await Promise.all([
        runtimeRequest<RuntimeHealth>('runtime.health'),
        runtimeRequest<AppSettings>('settings.get'),
        runtimeRequest<SystemInfo>('system.info'),
        runtimeRequest<RuntimeEvent[]>('events.recent', { limit: 8 }),
        invoke<boolean>('provider_credential_status'),
      ]);
      setHealth(nextHealth);
      setSettings({ ...DEFAULT_SETTINGS, ...nextSettings });
      setSystemInfo(nextInfo);
      setEvents(nextEvents);
      setProviderConfigured(nextCredentialStatus);
      setRuntimeState('ready');
      setLastChecked(new Date());
    } catch (error) {
      setRuntimeState('offline');
      setToast(error instanceof Error ? error.message : String(error));
    } finally {
      setBusy(false);
    }
  }, []);

  useEffect(() => { void refreshRuntime(); }, [refreshRuntime]);
  useEffect(() => {
    if (!toast) return;
    const timeout = window.setTimeout(() => setToast(''), 4200);
    return () => window.clearTimeout(timeout);
  }, [toast]);

  useEffect(() => {
    const applyTheme = () => {
      const effectiveTheme = settings.theme === 'system'
        ? (window.matchMedia('(prefers-color-scheme: light)').matches ? 'light' : 'dark')
        : settings.theme;
      document.documentElement.dataset.theme = effectiveTheme;
    };
    applyTheme();
    const media = window.matchMedia('(prefers-color-scheme: light)');
    media.addEventListener('change', applyTheme);
    document.documentElement.style.setProperty('--accent', settings.accentColor);
    document.documentElement.dataset.reduceMotion = String(settings.reduceMotion);
    return () => media.removeEventListener('change', applyTheme);
  }, [settings]);

  const saveSetting = useCallback(async (patch: Partial<AppSettings>) => {
    try {
      const updated = await runtimeRequest<AppSettings>('settings.update', { patch });
      setSettings({ ...DEFAULT_SETTINGS, ...updated });
      setToast('Preferences saved locally.');
    } catch (error) {
      setToast(error instanceof Error ? error.message : String(error));
    }
  }, []);

  const saveDefaultModel = useCallback(async (defaultModel: string) => {
    await saveSetting({ defaultModel });
  }, [saveSetting]);

  const saveWorkspaceRoot = useCallback(async (path: string) => {
    const checked = await runtimeRequest<{ path: string; name: string }>('agent.workspace.validate', { path });
    const projects = await runtimeRequest<Array<{ id: string; rootPath: string }>>('workspace.projects.list');
    const existing = projects.find((project) => project.rootPath.toLowerCase() === checked.path.toLowerCase());
    const project = existing ?? await runtimeRequest<{ id: string }>('workspace.project.add', { path: checked.path });
    await runtimeRequest('workspace.project.activate', { projectId: project.id });
    const updated = await runtimeRequest<AppSettings>('settings.get');
    setSettings({ ...DEFAULT_SETTINGS, ...updated });
    setToast(`Active project set to ${checked.path}`);
  }, []);

  const saveApiKey = useCallback(async (apiKey: string, baseUrl: string) => {
    const normalizedBaseUrl = baseUrl.trim().replace(/\/+$/, '');
    const updated = await runtimeRequest<AppSettings>('settings.update', { patch: { providerBaseUrl: normalizedBaseUrl } });
    setSettings({ ...DEFAULT_SETTINGS, ...updated });
    await invoke('provider_save_api_key', { apiKey });
    setProviderConfigured(true);
    setToast('API key saved securely in Windows Credential Manager.');
  }, []);

  const deleteApiKey = useCallback(async () => {
    await invoke('provider_delete_api_key');
    setProviderConfigured(false);
    setToast('Saved provider API key removed.');
  }, []);

  const activeLabel = navItems.find((item) => item.id === activePage)?.label ?? 'Overview';
  const pageContent = useMemo(() => {
    switch (activePage) {
      case 'chat':
        return <ChatPage settings={settings} apiConfigured={providerConfigured} onOpenSettings={() => setActivePage('settings')} onSaveDefaultModel={saveDefaultModel} onSaveWorkspaceRoot={saveWorkspaceRoot} onToast={setToast} />;
      case 'settings':
        return <SettingsPage settings={settings} systemInfo={systemInfo} apiConfigured={providerConfigured} onSave={saveSetting} onRefresh={refreshRuntime} onSaveApiKey={saveApiKey} onDeleteApiKey={deleteApiKey} busy={busy} />;
      case 'workspace':
        return <WorkspacePage settings={settings} onRefreshSettings={refreshRuntime} onToast={setToast} />;
      case 'agents':
        return <AgentRunsPage onOpenChat={() => setActivePage('chat')} />;
      case 'mcp':
        return <McpPage onToast={setToast} />;
      case 'skills':
        return <SkillsPage onToast={setToast} />;
      case 'extensions':
        return <ExtensionsPage onToast={setToast} />;
      default:
        return <OverviewPage health={health} systemInfo={systemInfo} events={events} lastChecked={lastChecked} onRefresh={refreshRuntime} busy={busy} />;
    }
  }, [activePage, settings, systemInfo, saveSetting, saveDefaultModel, saveWorkspaceRoot, saveApiKey, deleteApiKey, providerConfigured, refreshRuntime, busy, health, events, lastChecked]);

  return (
    <div className="app-shell">
      <aside className={`sidebar ${sidebarOpen ? 'sidebar-open' : ''}`}>
        <div className="brand-row">
          <div className="brand-mark"><Command size={19} strokeWidth={2.3} /></div>
          <div className="brand-copy"><strong>relaydesk</strong><span>PERSONAL AI WORKSPACE</span></div>
          <button className="icon-button sidebar-close" onClick={() => setSidebarOpen(false)} aria-label="Close menu"><X size={17} /></button>
        </div>

        <button className="workspace-switcher">
          <div className="workspace-avatar">R</div>
          <div className="workspace-copy"><strong>Personal workspace</strong><span>Local environment</span></div>
          <ChevronDown size={15} className="muted-icon" />
        </button>

        <nav className="side-nav" aria-label="Main navigation">
          {['WORKSPACE', 'BUILD', 'PREFERENCES'].map((group) => (
            <div className="nav-group" key={group}>
              <div className="nav-heading">{group}</div>
              {navItems.filter((item) => item.group === group).map((item) => {
                const Icon = item.icon;
                return (
                  <button key={item.id} className={`nav-item ${activePage === item.id ? 'active' : ''}`} onClick={() => { setActivePage(item.id); setSidebarOpen(false); }}>
                    <Icon size={17} strokeWidth={1.8} /><span>{item.label}</span>
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-bottom">
          <div className="local-card">
            <div className="local-card-head"><span className="status-dot" /><span>LOCAL RUNTIME</span><span className="local-status">{runtimeState === 'ready' ? 'READY' : runtimeState === 'checking' ? 'CHECKING' : 'OFFLINE'}</span></div>
            <div className="local-card-title">Your workspace stays on this device.</div>
            <div className="local-card-caption">Only requests sent to an AI provider leave your computer.</div>
          </div>
          <button className="profile-row" onClick={() => setActivePage('settings')}>
            <div className="profile-avatar">U</div>
            <div className="profile-copy"><strong>Local user</strong><span>Personal edition</span></div>
            <MoreHorizontal size={18} className="muted-icon" />
          </button>
        </div>
      </aside>

      {sidebarOpen && <button className="mobile-scrim" onClick={() => setSidebarOpen(false)} aria-label="Close navigation" />}

      <main className="main-area">
        <header className="topbar">
          <div className="topbar-left">
            <button className="icon-button menu-button" onClick={() => setSidebarOpen(true)} aria-label="Open menu"><Menu size={19} /></button>
            <div className="breadcrumb"><span>Workspace</span><span className="breadcrumb-slash">/</span><strong>{activeLabel}</strong></div>
          </div>
          <div className="topbar-right">
            <div className={`runtime-pill ${runtimeState}`}><span className="status-dot" />{runtimeState === 'ready' ? 'Runtime ready' : runtimeState === 'checking' ? 'Connecting' : 'Runtime offline'}</div>
            <button className="icon-button" onClick={() => void refreshRuntime()} disabled={busy} aria-label="Refresh status" title="Refresh status"><RefreshCw size={16} className={busy ? 'spin' : ''} /></button>
            <div className="topbar-divider" />
            <button className="help-button" onClick={() => setToast('RelayDesk v0.7.0 · See docs/PHASE-6-REPORT.md')}><CircleHelp size={16} /><span>Help</span></button>
          </div>
        </header>

        <div className="page-wrap">
          <div className="page-content">{pageContent}</div>
          <footer className="app-footer"><span>RELAYDESK <b>·</b> v0.7.0 WORKSPACE + PLUGINS + MCP</span><span><LockKeyhole size={12} /> LOCAL-FIRST BY DEFAULT</span></footer>
        </div>
      </main>

      {toast && <div className="toast"><div className="toast-icon"><Check size={15} /></div><span>{toast}</span><button onClick={() => setToast('')} aria-label="Dismiss notification"><X size={14} /></button></div>}
    </div>
  );
}

function OverviewPage({ health, systemInfo, events, lastChecked, onRefresh, busy }: {
  health: RuntimeHealth | null; systemInfo: SystemInfo | null; events: RuntimeEvent[]; lastChecked: Date | null; onRefresh: () => void; busy: boolean;
}) {
  const runtimeReady = health?.status === 'ready';
  return (
    <>
      <div className="page-heading-row">
        <div><div className="eyebrow">PERSONAL AI AGENT PLATFORM <span className="eyebrow-line" /></div><h1>Your workspace,<br /><span>ready for intelligence.</span></h1><p className="page-lede">A local-first foundation for multi-model AI, agent execution, and the tools you use every day.</p></div>
        <div className="heading-orbit"><div className="orbit-ring orbit-one" /><div className="orbit-ring orbit-two" /><div className="orbit-core"><Command size={25} /></div><span className="orbit-point point-one" /><span className="orbit-point point-two" /><span className="orbit-point point-three" /></div>
      </div>

      <section className="status-banner">
        <div className={`status-banner-icon ${runtimeReady ? 'good' : 'pending'}`}>{runtimeReady ? <ShieldCheck size={21} /> : <Activity size={21} />}</div>
        <div className="status-banner-copy"><strong>{runtimeReady ? 'Local runtime is connected' : 'Waiting for local runtime'}</strong><span>{runtimeReady ? 'Your app shell, Node runtime, and SQLite database are communicating.' : 'The desktop backend has not reported ready yet. Check the runtime setup or retry.'}</span></div>
        <div className="status-banner-meta"><span className="status-dot" />{runtimeReady ? 'OPERATIONAL' : 'CHECK REQUIRED'}</div>
        <button className="button button-quiet" onClick={onRefresh} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''} /> Recheck</button>
      </section>

      <div className="section-title-row"><div><div className="section-kicker">FOUNDATION STATUS</div><h2>System overview</h2></div><span className="subtle-meta">{lastChecked ? `Checked ${lastChecked.toLocaleTimeString()}` : 'Not checked yet'}</span></div>
      <div className="metrics-grid">
        <MetricCard icon={Cpu} label="Application shell" value="Tauri 2" detail="Native desktop container" state="Configured" ok />
        <MetricCard icon={Workflow} label="Local runtime" value={runtimeReady ? 'Connected' : 'Pending'} detail={health?.nodeVersion ?? 'Node.js process'} state={runtimeReady ? 'Healthy' : 'Unavailable'} ok={runtimeReady} />
        <MetricCard icon={Database} label="Local storage" value={health?.database.status === 'connected' ? 'SQLite' : 'Pending'} detail={health?.database.sizeBytes !== undefined ? formatBytes(health.database.sizeBytes) + ' database' : 'Persistent app data'} state={health?.database.status === 'connected' ? 'Healthy' : 'Unavailable'} ok={health?.database.status === 'connected'} />
        <MetricCard icon={ShieldCheck} label="Security baseline" value="OS credential vault" detail="Provider key excluded from SQLite and logs" state="Protected" ok />
      </div>

      <div className="dashboard-grid">
        <section className="panel roadmap-panel">
          <div className="panel-heading"><div><div className="section-kicker">BUILD PLAN</div><h3>What comes next</h3></div><span className="mini-chip">PHASE 6 / 8</span></div>
          <div className="roadmap-list">
            <RoadmapRow icon={Monitor} title="Desktop foundation" detail="App shell, local runtime, SQLite, settings, logs" status="complete" />
            <RoadmapRow icon={MessageSquareText} title="AI chat core" detail="RelayRouter, model discovery, streaming conversations" status="complete" />
            <RoadmapRow icon={Bot} title="Single Agent" detail="Modes, bounded tool loop, stop, retry, workspace tools" status="complete" />
            <RoadmapRow icon={Plug} title="MCP runtime" detail="Local tools, server lifecycle, controlled execution" status="complete" />
            <RoadmapRow icon={Sparkles} title="Skills + extension system" detail="Multi-source skill collections, plugin install, permissions, updates" status="complete" />
            <RoadmapRow icon={FolderKanban} title="Advanced Workspace" detail="Project explorer, editor, diff review, managed terminal, project context" status="complete" />
            <RoadmapRow icon={Bot} title="Multi-Agent" detail="Group orchestration, task board, agent isolation and review" status="next" />
          </div>
          <div className="panel-bottom-note"><span>Small, verifiable milestones.</span><span>Built in layers <ArrowDownRight size={13} /></span></div>
        </section>

        <section className="panel activity-panel">
          <div className="panel-heading"><div><div className="section-kicker">OBSERVABILITY</div><h3>Recent activity</h3></div><span className="activity-count">{events.length} EVENTS</span></div>
          {events.length > 0 ? <div className="activity-list">{events.slice(0, 5).map((event) => <div className="activity-row" key={event.id}><div className="activity-icon"><Activity size={14} /></div><div className="activity-copy"><strong>{event.type}</strong><span>{event.summary || 'Runtime event recorded'}</span></div><time>{new Date(event.createdAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</time></div>)}</div> : <div className="empty-activity"><div className="empty-activity-icon"><Activity size={20} /></div><strong>No activity yet</strong><span>Runtime events will appear here as the platform grows.</span></div>}
          <div className="panel-bottom-note"><span>Logs are stored on this device.</span><span><FileCode2 size={13} /> runtime.log</span></div>
        </section>
      </div>

      <section className="foundation-strip">
        <div className="foundation-strip-icon"><Sparkles size={18} /></div>
        <div><strong>One desktop. Many capabilities.</strong><span>Models, modes, skills, plugins, and MCP stay separate — so each layer can evolve without locking the others.</span></div>
        <span className="foundation-stamp">DESIGNED TO EXTEND <ArrowRight size={13} /></span>
      </section>
      {systemInfo && <div className="system-caption">{systemInfo.operatingSystem} · {systemInfo.architecture} · Data stored in {systemInfo.dataDirectory}</div>}
    </>
  );
}

function MetricCard({ icon: Icon, label, value, detail, state, ok }: { icon: typeof Cpu; label: string; value: string; detail: string; state: string; ok?: boolean }) {
  return <div className="metric-card"><div className="metric-card-top"><div className="metric-icon"><Icon size={17} /></div><span className={`metric-state ${ok ? 'ok' : 'wait'}`}><span />{state}</span></div><div className="metric-label">{label}</div><div className="metric-value">{value}</div><div className="metric-detail">{detail}</div></div>;
}

function RoadmapRow({ icon: Icon, title, detail, status }: { icon: typeof Cpu; title: string; detail: string; status: 'complete' | 'next' | 'queued' }) {
  return <div className={`roadmap-row ${status}`}><div className="roadmap-icon"><Icon size={16} /></div><div className="roadmap-copy"><strong>{title}</strong><span>{detail}</span></div><div className={`roadmap-status ${status}`}>{status === 'complete' ? <><Check size={12} /> DONE</> : status === 'next' ? 'NEXT UP' : 'QUEUED'}</div></div>;
}

type WorkspaceProject = { id: string; name: string; rootPath: string; instructions: string; active: boolean; createdAt: string; updatedAt: string; lastOpenedAt: string | null };
type WorkspaceEntry = { name: string; path: string; type: 'file' | 'directory'; sizeBytes: number; modifiedAt: string; textFile: boolean };
type WorkspaceFile = { path: string; content: string; sizeBytes: number; hash: string; modifiedAt: string };
type WorkspaceSearchResult = { path: string; line: number; preview: string };
type TerminalRun = { id: string; command: string; args?: string[]; cwd: string; exitCode: number | null; status: string; output: string; durationMs: number; createdAt?: string; timedOut?: boolean; truncated?: boolean; spawnError?: string | null };

function simpleDiff(before: string, after: string) {
  const left = before.split(/\r?\n/);
  const right = after.split(/\r?\n/);
  let prefix = 0;
  while (prefix < left.length && prefix < right.length && left[prefix] === right[prefix]) prefix += 1;
  let suffix = 0;
  while (suffix < left.length - prefix && suffix < right.length - prefix && left[left.length - 1 - suffix] === right[right.length - 1 - suffix]) suffix += 1;
  return {
    commonTop: left.slice(0, prefix),
    removed: left.slice(prefix, left.length - suffix),
    added: right.slice(prefix, right.length - suffix),
    commonBottom: suffix ? left.slice(left.length - suffix) : [],
  };
}

function WorkspacePage({ settings, onRefreshSettings, onToast }: { settings: AppSettings; onRefreshSettings: () => Promise<void>; onToast: (message: string) => void }) {
  const [projects, setProjects] = useState<WorkspaceProject[]>([]);
  const [projectPathInput, setProjectPathInput] = useState(settings.workspaceRoot);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [currentPath, setCurrentPath] = useState('.');
  const [entries, setEntries] = useState<WorkspaceEntry[]>([]);
  const [truncated, setTruncated] = useState(false);
  const [selectedPath, setSelectedPath] = useState('');
  const [originalContent, setOriginalContent] = useState('');
  const [draftContent, setDraftContent] = useState('');
  const [originalHash, setOriginalHash] = useState<string | null>(null);
  const [showDiff, setShowDiff] = useState(false);
  const [tab, setTab] = useState<'files' | 'terminal'>('files');
  const [searchQuery, setSearchQuery] = useState('');
  const [searchResults, setSearchResults] = useState<WorkspaceSearchResult[]>([]);
  const [searching, setSearching] = useState(false);
  const [contextOpen, setContextOpen] = useState(false);
  const [projectInstructions, setProjectInstructions] = useState('');
  const [terminalCommand, setTerminalCommand] = useState('');
  const [terminalCwd, setTerminalCwd] = useState('.');
  const [terminalResult, setTerminalResult] = useState<TerminalRun | null>(null);
  const [terminalHistory, setTerminalHistory] = useState<TerminalRun[]>([]);
  const dirty = Boolean(selectedPath) && draftContent !== originalContent;
  const activeProject = projects.find((project) => project.active) ?? null;
  const diff = useMemo(() => simpleDiff(originalContent, draftContent), [originalContent, draftContent]);

  const refreshProjects = useCallback(async () => {
    const result = await runtimeRequest<WorkspaceProject[]>('workspace.projects.list');
    setProjects(result);
    const active = result.find((project) => project.active);
    if (active) setProjectPathInput(active.rootPath);
  }, []);

  const loadTree = useCallback(async (path = '.') => {
    try {
      const result = await runtimeRequest<{ entries: WorkspaceEntry[]; truncated: boolean }>('workspace.tree.list', { path });
      setEntries(result.entries);
      setTruncated(result.truncated);
      setCurrentPath(path);
      setError('');
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
      setEntries([]);
    }
  }, []);

  const loadTerminalHistory = useCallback(async () => {
    try { setTerminalHistory(await runtimeRequest<TerminalRun[]>('workspace.terminal.history')); }
    catch { setTerminalHistory([]); }
  }, []);

  const refreshAll = useCallback(async () => {
    setLoading(true);
    try {
      await refreshProjects();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : String(cause));
    } finally { setLoading(false); }
  }, [refreshProjects]);

  useEffect(() => { void refreshAll(); }, [refreshAll]);
  useEffect(() => {
    if (!activeProject) {
      setEntries([]);
      setSelectedPath('');
      return;
    }
    void loadTree('.');
    void (async () => {
      try {
        const [contextResult] = await Promise.all([
          runtimeRequest<{ instructions: string }>('workspace.project.context.get'),
          loadTerminalHistory(),
        ]);
        setProjectInstructions(contextResult.instructions);
      } catch { setProjectInstructions(''); }
    })();
  }, [activeProject?.id, loadTree, loadTerminalHistory]);

  const chooseProject = async (projectId: string) => {
    setBusy(true);
    try {
      await runtimeRequest('workspace.project.activate', { projectId });
      setSelectedPath(''); setOriginalContent(''); setDraftContent(''); setOriginalHash(null); setShowDiff(false);
      await refreshProjects();
      await onRefreshSettings();
      onToast('Active project changed.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const addProject = async () => {
    const path = projectPathInput.trim();
    if (!path) return;
    setBusy(true);
    try {
      const added = await runtimeRequest<{ id: string; name: string }>('workspace.project.add', { path });
      await runtimeRequest('workspace.project.activate', { projectId: added.id });
      await refreshProjects(); await onRefreshSettings();
      setCurrentPath('.'); setSelectedPath(''); setTerminalResult(null);
      onToast(`Project ${added.name} added.`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const openEntry = async (entry: WorkspaceEntry) => {
    if (entry.type === 'directory') { await loadTree(entry.path); setSelectedPath(''); setShowDiff(false); return; }
    if (!entry.textFile) { onToast('This file type is not supported by the text editor.'); return; }
    setBusy(true);
    try {
      const file = await runtimeRequest<WorkspaceFile>('workspace.file.read', { path: entry.path });
      setSelectedPath(file.path); setOriginalContent(file.content); setDraftContent(file.content); setOriginalHash(file.hash); setShowDiff(false); setError('');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const createFile = () => {
    const path = window.prompt('New file path relative to project root', currentPath === '.' ? 'notes.md' : `${currentPath}/notes.md`);
    if (!path?.trim()) return;
    setSelectedPath(path.trim().replace(/\\/g, '/'));
    setOriginalContent(''); setDraftContent(''); setOriginalHash(null); setShowDiff(true);
    onToast('New file draft created. Review the diff before applying.');
  };

  const createFolder = async () => {
    const path = window.prompt('New folder path relative to project root', currentPath === '.' ? 'new-folder' : `${currentPath}/new-folder`);
    if (!path?.trim()) return;
    try {
      await runtimeRequest('workspace.folder.create', { path: path.trim() });
      await loadTree(currentPath);
      onToast('Folder created.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
  };

  const applyChanges = async () => {
    if (!selectedPath) return;
    setBusy(true);
    try {
      const saved = await runtimeRequest<{ hash: string; backupPath: string | null; created: boolean }>('workspace.file.save', {
        path: selectedPath, content: draftContent, expectedHash: originalHash,
      });
      setOriginalContent(draftContent); setOriginalHash(saved.hash); setShowDiff(false);
      await loadTree(currentPath);
      onToast(saved.created ? `Created ${selectedPath}.` : `Saved ${selectedPath}${saved.backupPath ? ` · backup: ${saved.backupPath}` : ''}`);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const runSearch = async () => {
    if (!searchQuery.trim()) { setSearchResults([]); return; }
    setSearching(true);
    try {
      const result = await runtimeRequest<{ results: WorkspaceSearchResult[] }>('workspace.search', { query: searchQuery.trim() });
      setSearchResults(result.results);
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setSearching(false); }
  };

  const saveContext = async () => {
    if (!activeProject) return;
    setBusy(true);
    try {
      await runtimeRequest('workspace.project.context.update', { projectId: activeProject.id, instructions: projectInstructions });
      setContextOpen(false);
      onToast('Project context saved. It will be included in new Agent runs.');
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const runTerminal = async () => {
    if (!terminalCommand.trim()) return;
    const accepted = window.confirm(`Run this direct executable command inside ${activeProject?.rootPath ?? 'the active project'}?\n\n${terminalCommand}\n\nNo shell is used. Review the executable and arguments before approving.`);
    if (!accepted) return;
    setBusy(true); setTerminalResult(null);
    try {
      const result = await runtimeRequest<TerminalRun>('workspace.terminal.run', { commandLine: terminalCommand, cwd: terminalCwd || '.', timeoutMs: 60_000 });
      setTerminalResult(result); setTerminalCommand(''); await loadTerminalHistory();
    } catch (cause) { setError(cause instanceof Error ? cause.message : String(cause)); }
    finally { setBusy(false); }
  };

  const navigateUp = () => {
    if (currentPath === '.') return;
    const parts = currentPath.split(/[\\/]/).filter(Boolean);
    parts.pop();
    void loadTree(parts.length ? parts.join('/') : '.');
  };

  const renderDiffPane = (kind: 'before' | 'after') => {
    const lines = kind === 'before'
      ? [...diff.commonTop.map((text) => ({ text, type: 'same' })), ...diff.removed.map((text) => ({ text, type: 'removed' })), ...diff.commonBottom.map((text) => ({ text, type: 'same' }))]
      : [...diff.commonTop.map((text) => ({ text, type: 'same' })), ...diff.added.map((text) => ({ text, type: 'added' })), ...diff.commonBottom.map((text) => ({ text, type: 'same' }))];
    return <pre className="workspace-diff-code">{lines.map((line, index) => <span className={`diff-line ${line.type}`} key={`${index}-${line.type}`}><i>{index + 1}</i>{line.text || ' '}</span>)}</pre>;
  };

  return (
    <div className="workspace-page">
      <div className="workspace-page-heading">
        <div><div className="eyebrow">PROJECT ENVIRONMENT <span className="eyebrow-line" /></div><h1>Workspace</h1><p className="page-lede">Explore, edit, review, and run tools inside your selected local project.</p></div>
        <div className="workspace-heading-actions"><button className="button button-quiet" onClick={() => void refreshAll()} disabled={loading}><RefreshCw size={13} /> Refresh</button><button className="button button-primary" onClick={() => void createFile()} disabled={!activeProject}><FilePlus2 size={13} /> New file</button></div>
      </div>

      <section className="panel workspace-project-bar">
        <div className="workspace-project-identity"><div className="workspace-project-icon"><FolderKanban size={17} /></div><div><span>ACTIVE PROJECT</span><strong>{activeProject?.name ?? 'No project selected'}</strong><small>{activeProject?.rootPath ?? 'Add a local project folder to start.'}</small></div></div>
        <div className="workspace-project-controls">
          <select value={activeProject?.id ?? ''} onChange={(event) => { if (event.target.value) void chooseProject(event.target.value); }} disabled={!projects.length || busy} aria-label="Active project">
            {!projects.length && <option value="">No projects yet</option>}
            {projects.map((project) => <option key={project.id} value={project.id}>{project.name}</option>)}
          </select>
          <input value={projectPathInput} onChange={(event) => setProjectPathInput(event.target.value)} placeholder="D:\\Development\\MyProject" aria-label="Project folder path" />
          <button className="button button-quiet" onClick={() => void addProject()} disabled={busy || !projectPathInput.trim()}><Plus size={13} /> Add project</button>
        </div>
      </section>

      {error && <div className="workspace-error"><AlertTriangle size={14} /><span>{error}</span><button className="icon-button" onClick={() => setError('')}><X size={13} /></button></div>}

      {!activeProject ? (
        <section className="panel workspace-empty"><div className="module-hero-icon"><FolderOpen size={24} /></div><h2>Open a project folder</h2><p>Enter an absolute folder path above. RelayDesk will register it as a project without moving or copying your files.</p><span className="workspace-empty-note">Access remains scoped to the folders you add here.</span></section>
      ) : (
        <>
          <div className="workspace-main-toolbar">
            <div className="workspace-tabs"><button className={tab === 'files' ? 'active' : ''} onClick={() => setTab('files')}><Folder size={13} /> Explorer</button><button className={tab === 'terminal' ? 'active' : ''} onClick={() => { setTab('terminal'); void loadTerminalHistory(); }}><TerminalIcon size={13} /> Terminal</button></div>
            <div className="workspace-toolbar-actions"><button className="button button-quiet" onClick={() => setContextOpen((value) => !value)}><ClipboardList size={13} /> Project context</button><button className="button button-quiet" onClick={() => void createFolder()}><FolderOpen size={13} /> New folder</button></div>
          </div>

          {contextOpen && <section className="panel workspace-context-panel"><div className="panel-heading"><div><div className="section-kicker">PROJECT INSTRUCTIONS</div><h3>Context for this project</h3></div><button className="button button-primary" onClick={() => void saveContext()} disabled={busy}><Save size={13} /> Save context</button></div><textarea value={projectInstructions} onChange={(event) => setProjectInstructions(event.target.value)} placeholder="Describe the stack, conventions, important folders, build commands, and project-specific rules…" rows={5} /><p>These instructions are appended to future Single Agent runs for this project. They do not override system safety or tool permissions.</p></section>}

          {tab === 'files' ? (
            <div className="workspace-layout">
              <aside className="panel workspace-explorer">
                <div className="workspace-pane-heading"><div><div className="section-kicker">PROJECT FILES</div><strong>Explorer</strong></div><button className="icon-button" onClick={() => void loadTree(currentPath)} aria-label="Refresh files"><RefreshCw size={13} /></button></div>
                <div className="workspace-search"><Search size={13} /><input value={searchQuery} onChange={(event) => setSearchQuery(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void runSearch(); }} placeholder="Search project text" /><button onClick={() => void runSearch()} disabled={searching}><ArrowRight size={13} /></button></div>
                {searchResults.length > 0 && <div className="workspace-search-results"><div className="section-kicker">SEARCH RESULTS · {searchResults.length}</div>{searchResults.map((item, index) => <button key={`${item.path}-${item.line}-${index}`} onClick={async () => { const treePath = item.path.split('/').slice(0, -1).join('/') || '.'; await loadTree(treePath); const file = await runtimeRequest<WorkspaceFile>('workspace.file.read', { path: item.path }); setSelectedPath(file.path); setOriginalContent(file.content); setDraftContent(file.content); setOriginalHash(file.hash); }}><strong>{item.path}:{item.line}</strong><span>{item.preview}</span></button>)}</div>}
                <div className="workspace-breadcrumb"><button onClick={() => void loadTree('.')}>root</button>{currentPath !== '.' && currentPath.split('/').map((part, index, parts) => <span key={`${part}-${index}`}><ChevronRight size={10} /><button onClick={() => void loadTree(parts.slice(0, index + 1).join('/'))}>{part}</button></span>)}</div>
                <div className="workspace-file-list">
                  {currentPath !== '.' && <button className="workspace-file-row parent" onClick={navigateUp}><ChevronLeft size={14} /><span>..</span></button>}
                  {loading ? <div className="workspace-file-empty">Loading project…</div> : entries.length === 0 ? <div className="workspace-file-empty">This folder is empty.</div> : entries.map((entry) => <button key={entry.path} className={`workspace-file-row ${selectedPath === entry.path ? 'selected' : ''}`} onClick={() => void openEntry(entry)} title={entry.path}>{entry.type === 'directory' ? <Folder size={14} /> : entry.textFile ? <FileCode2 size={14} /> : <FileJson size={14} />}<span>{entry.name}</span>{entry.type === 'directory' && <ChevronRight size={12} className="workspace-row-chevron" />}</button>)}
                  {truncated && <div className="workspace-file-empty">Showing first 600 entries.</div>}
                </div>
                <div className="workspace-explorer-footer"><span>{entries.length} entries</span><span>Local only</span></div>
              </aside>

              <section className="panel workspace-editor-panel">
                <div className="workspace-pane-heading workspace-editor-heading"><div><div className="section-kicker">{showDiff ? 'REVIEW CHANGES' : 'EDITOR'}</div><strong>{selectedPath || 'No file open'}</strong></div><div className="workspace-editor-actions">{dirty && <span className="workspace-dirty-dot">Unsaved</span>}{dirty && !showDiff && <button className="button button-quiet" onClick={() => setShowDiff(true)}><Code2 size={13} /> Review diff</button>}{showDiff && dirty && <><button className="button button-quiet" onClick={() => { setDraftContent(originalContent); setShowDiff(false); }}><RotateCcw size={13} /> Discard</button><button className="button button-primary" onClick={() => void applyChanges()} disabled={busy}><Check size={13} /> Apply changes</button></>}</div></div>
                {!selectedPath ? <div className="workspace-editor-empty"><FileCode2 size={24} /><strong>Select a text file</strong><span>Choose a file from Explorer or create a new file.</span></div> : showDiff ? (
                  <div className="workspace-diff-view"><div className="workspace-diff-summary"><span><b className="diff-remove-count">− {diff.removed.length}</b> lines</span><span><b className="diff-add-count">+ {diff.added.length}</b> lines</span><span>Review before applying</span></div><div className="workspace-diff-columns"><div><div className="workspace-diff-title">BEFORE</div>{renderDiffPane('before')}</div><div><div className="workspace-diff-title">AFTER</div>{renderDiffPane('after')}</div></div></div>
                ) : (
                  <div className="workspace-editor-body"><div className="workspace-editor-gutter">{draftContent.split(/\r?\n/).map((_, index) => <span key={index}>{index + 1}</span>)}</div><textarea value={draftContent} onChange={(event) => setDraftContent(event.target.value)} spellCheck={false} autoCapitalize="off" autoCorrect="off" aria-label={`Editor ${selectedPath}`} /></div>
                )}
                <div className="workspace-editor-status"><span>{selectedPath ? `${draftContent.split(/\r?\n/).length} lines · ${formatBytes(new Blob([draftContent]).size)}` : 'Ready'}</span><span>{activeProject.name}</span></div>
              </section>
            </div>
          ) : (
            <div className="workspace-terminal-layout">
              <section className="panel workspace-terminal-panel"><div className="workspace-pane-heading"><div><div className="section-kicker">MANAGED PROCESS RUNNER</div><strong><TerminalIcon size={14} /> Terminal</strong></div><span className="mini-chip">NO SHELL · DIRECT PROCESS</span></div><p className="workspace-terminal-note">Commands run with the project folder as the working directory. Each execution asks for confirmation, uses a direct executable (no shell), and has a 60-second timeout.</p><label className="workspace-terminal-label">WORKING DIRECTORY (RELATIVE TO PROJECT)</label><input className="workspace-terminal-input" value={terminalCwd} onChange={(event) => setTerminalCwd(event.target.value)} placeholder="." /><label className="workspace-terminal-label">COMMAND LINE</label><div className="workspace-command-row"><input className="workspace-terminal-input" value={terminalCommand} onChange={(event) => setTerminalCommand(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter') void runTerminal(); }} placeholder='node --version  ·  git status  ·  npm run build' /><button className="button button-primary" onClick={() => void runTerminal()} disabled={busy || !terminalCommand.trim()}><Play size={13} /> Run</button></div><div className="workspace-terminal-output"><div className="workspace-terminal-output-head"><span>{terminalResult ? `${terminalResult.status.toUpperCase()} · EXIT ${terminalResult.exitCode ?? '—'}` : 'OUTPUT'}</span>{terminalResult && <span>{terminalResult.durationMs} ms</span>}</div><pre>{terminalResult ? terminalResult.output || terminalResult.spawnError || '(no output)' : 'Command output will appear here.'}</pre></div></section>
              <aside className="panel workspace-terminal-history"><div className="workspace-pane-heading"><div><div className="section-kicker">RECENT EXECUTIONS</div><strong>History</strong></div><button className="icon-button" onClick={() => void loadTerminalHistory()}><RefreshCw size={13} /></button></div>{terminalHistory.length === 0 ? <div className="workspace-file-empty">No commands run yet.</div> : terminalHistory.map((item) => <button key={item.id} className="workspace-terminal-history-item" onClick={() => setTerminalResult(item)}><span><b>{item.command} {item.args?.join(' ')}</b><small>{item.cwd} · {item.status} · {item.durationMs} ms</small></span><Clock3 size={12} /></button>)}</aside>
            </div>
          )}
        </>
      )}
      <div className="workspace-security-note"><ShieldCheck size={13} /> File access is restricted to registered project folders. Secret files, dependency directories, and symlinks are excluded. Existing files are backed up before save.</div>
    </div>
  );
}


type AgentMode = 'ask' | 'plan' | 'code' | 'agent' | 'debug';
type AgentStreamEvent = { event: string; text?: string; error?: string; data?: Record<string, unknown> };
type AgentRunResult = { runId: string; answer: string; model: string; steps: number; toolCalls: number };
type AgentRunItem = { id: string; conversationId: string; mode: string; modelId: string; status: string; summary: string; createdAt: string; updatedAt: string };
type AgentActivity = { id: string; type: string; label: string; detail: string; ok?: boolean };
type ContextInfo = { includedMessages: number; estimatedTokens: number; workspaceRoot: string | null; availableTools: string[] };

function ChatPage({ settings, apiConfigured, onOpenSettings, onSaveDefaultModel, onSaveWorkspaceRoot, onToast }: {
  settings: AppSettings;
  apiConfigured: boolean;
  onOpenSettings: () => void;
  onSaveDefaultModel: (model: string) => Promise<void>;
  onSaveWorkspaceRoot: (path: string) => Promise<void>;
  onToast: (message: string) => void;
}) {
  const [models, setModels] = useState<ProviderModel[]>([]);
  const [conversations, setConversations] = useState<Conversation[]>([]);
  const [activeConversationId, setActiveConversationId] = useState('');
  const [messages, setMessages] = useState<StoredMessage[]>([]);
  const [prompt, setPrompt] = useState('');
  const [loading, setLoading] = useState(true);
  const [loadingModels, setLoadingModels] = useState(false);
  const [sending, setSending] = useState(false);
  const [chatError, setChatError] = useState('');
  const [model, setModel] = useState(settings.defaultModel);
  const [modelSearch, setModelSearch] = useState('');
  const [mode, setMode] = useState<AgentMode>('ask');
  const [workspaceInput, setWorkspaceInput] = useState(settings.workspaceRoot);
  const [workspaceBusy, setWorkspaceBusy] = useState(false);
  const [activeRunId, setActiveRunId] = useState('');
  const [activities, setActivities] = useState<AgentActivity[]>([]);
  const [contextInfo, setContextInfo] = useState<ContextInfo | null>(null);
  const [lastPrompt, setLastPrompt] = useState('');
  const [canRetry, setCanRetry] = useState(false);
  const [pendingMcpApproval, setPendingMcpApproval] = useState<McpApprovalPrompt | null>(null);
  const cancelledByUser = useRef(false);
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async (conversationId: string) => {
    const rows = await runtimeRequest<StoredMessage[]>('conversation.messages', { conversationId });
    setMessages(rows);
  }, []);

  const loadConversations = useCallback(async () => {
    let rows = await runtimeRequest<Conversation[]>('conversations.list');
    if (rows.length === 0) {
      const created = await runtimeRequest<Conversation>('conversation.create', { modelId: settings.defaultModel, mode: 'ask' });
      rows = [created];
    }
    setConversations(rows);
    const selected = rows.find((row) => row.id === activeConversationId) ?? rows[0];
    setActiveConversationId(selected.id);
    setMode((selected.mode as AgentMode) || 'ask');
    await loadMessages(selected.id);
  }, [activeConversationId, loadMessages, settings.defaultModel]);

  const loadModels = useCallback(async () => {
    if (!apiConfigured) { setModels([]); return; }
    setLoadingModels(true);
    try {
      const rows = await runtimeRequest<ProviderModel[]>('provider.models', { baseUrl: settings.providerBaseUrl });
      setModels(rows);
      if (!settings.defaultModel && rows.length > 0) {
        setModel(rows[0].id);
        await onSaveDefaultModel(rows[0].id);
      } else if (settings.defaultModel) setModel(settings.defaultModel);
      setChatError('');
    } catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
    finally { setLoadingModels(false); }
  }, [apiConfigured, settings.providerBaseUrl, settings.defaultModel, onSaveDefaultModel]);

  useEffect(() => {
    let active = true;
    const boot = async () => {
      try { await loadConversations(); }
      catch (error) { if (active) setChatError(error instanceof Error ? error.message : String(error)); }
      finally { if (active) setLoading(false); }
      if (active) await loadModels();
    };
    void boot();
    return () => { active = false; };
  }, [loadConversations, loadModels]);

  useEffect(() => { setWorkspaceInput(settings.workspaceRoot); }, [settings.workspaceRoot]);
  useEffect(() => { if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight; }, [messages, activities]);

  const filteredModels = useMemo(() => models.filter((item) => item.id.toLowerCase().includes(modelSearch.toLowerCase())), [models, modelSearch]);

  const createConversation = async () => {
    try {
      const created = await runtimeRequest<Conversation>('conversation.create', { modelId: model || settings.defaultModel, mode });
      setConversations((current) => [created, ...current]);
      setActiveConversationId(created.id);
      setMessages([]); setActivities([]); setContextInfo(null); setCanRetry(false); setChatError('');
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
  };

  const selectConversation = async (id: string) => {
    setActiveConversationId(id); setChatError(''); setActivities([]); setContextInfo(null); setCanRetry(false);
    try {
      const selected = conversations.find((item) => item.id === id);
      setMode((selected?.mode as AgentMode) || 'ask');
      await loadMessages(id);
    } catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
  };

  const changeMode = async (nextMode: AgentMode) => {
    setMode(nextMode);
    if (activeConversationId) {
      try {
        await runtimeRequest('conversation.mode.update', { conversationId: activeConversationId, mode: nextMode });
        setConversations((current) => current.map((item) => item.id === activeConversationId ? { ...item, mode: nextMode } : item));
      } catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
    }
  };

  const saveWorkspace = async () => {
    setWorkspaceBusy(true);
    try { await onSaveWorkspaceRoot(workspaceInput.trim()); }
    catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
    finally { setWorkspaceBusy(false); }
  };

  const runAgent = async (content: string, appendUser = true) => {
    if (!content.trim() || sending) return;
    if (!apiConfigured) { setChatError('Add your RelayRouter API key in Settings before sending a message.'); return; }
    if (!model) { setChatError('No model is selected. Refresh the model list or choose a model.'); return; }
    const conversationId = activeConversationId;
    if (!conversationId) { setChatError('No active conversation. Create a new conversation and try again.'); return; }
    if ((mode === 'code' || mode === 'agent') && !settings.workspaceRoot) {
      setChatError('Set an active workspace folder before using Code or Agent mode.');
      return;
    }
    cancelledByUser.current = false;
    setChatError(''); setSending(true); setCanRetry(false); setActivities([]); setContextInfo(null);
    setLastPrompt(content);
    let userMessage: StoredMessage | null = null;
    const runId = crypto.randomUUID();
    setActiveRunId(runId);
    let answer = '';
    try {
      if (appendUser) {
        userMessage = await runtimeRequest<StoredMessage>('message.append', { conversationId, role: 'user', content, modelId: model });
        setMessages((current) => [...current, userMessage!, { id: 'agent-streaming-assistant', conversationId, role: 'assistant', content: '', modelId: model, createdAt: new Date().toISOString() }]);
      } else {
        setMessages((current) => [...current, { id: 'agent-streaming-assistant', conversationId, role: 'assistant', content: '', modelId: model, createdAt: new Date().toISOString() }]);
      }
      const channel = new Channel<AgentStreamEvent>();
      channel.onmessage = (event) => {
        const data = event.data ?? {};
        if (event.event === 'text.delta' && event.text) {
          answer += event.text;
          setMessages((current) => current.map((item) => item.id === 'agent-streaming-assistant' ? { ...item, content: answer } : item));
        } else if (event.event === 'context.ready') {
          setContextInfo({
            includedMessages: Number(data.includedMessages ?? 0),
            estimatedTokens: Number(data.estimatedTokens ?? 0),
            workspaceRoot: typeof data.workspaceRoot === 'string' ? data.workspaceRoot : null,
            availableTools: Array.isArray(data.availableTools) ? data.availableTools.filter((item): item is string => typeof item === 'string') : [],
          });
        } else if (event.event === 'step.started') {
          setActivities((current) => [...current, { id: crypto.randomUUID(), type: 'step', label: `Model step ${String(data.step ?? '')}`, detail: `Running bounded agent step ${String(data.step ?? '')} of ${String(data.maxSteps ?? 8)}.` }]);
        } else if (event.event === 'tool.started') {
          setActivities((current) => [...current, { id: crypto.randomUUID(), type: 'tool', label: `Calling ${String(data.toolName ?? 'tool')}`, detail: JSON.stringify(data.arguments ?? {}) }]);
        } else if (event.event === 'tool.finished') {
          const summary = String(data.summary ?? 'Tool completed.');
          setActivities((current) => [...current, { id: crypto.randomUUID(), type: 'result', label: summary, detail: JSON.stringify(data.result ?? {}).slice(0, 1200), ok: Boolean(data.ok) }]);
        } else if (event.event === 'mcp.approval.requested') {
          setPendingMcpApproval({
            approvalId: String(data.approvalId ?? ''),
            serverId: String(data.serverId ?? ''),
            serverName: String(data.serverName ?? 'MCP server'),
            toolName: String(data.toolName ?? 'tool'),
            arguments: (data.arguments && typeof data.arguments === 'object' ? data.arguments : {}) as Record<string, unknown>,
          });
          setActivities((current) => [...current, { id: crypto.randomUUID(), type: 'tool', label: `Approval required: ${String(data.serverName ?? 'MCP')}.${String(data.toolName ?? '')}`, detail: JSON.stringify(data.arguments ?? {}) }]);
        } else if (event.event === 'run.failed' || event.event === 'run.cancelled') {
          setPendingMcpApproval(null);
          setChatError(String(data.error ?? event.error ?? (event.event === 'run.cancelled' ? 'Agent stopped.' : 'Agent failed.')));
          setCanRetry(event.event === 'run.failed');
        }
      };
      const result = await invoke<AgentRunResult>('runtime_stream_request', {
        method: 'agent.run',
        params: { runId, conversationId, baseUrl: settings.providerBaseUrl, model, mode },
        onEvent: channel,
      });
      answer = result.answer || answer;
      if (!answer.trim()) throw new Error('The agent completed without a final response.');
      const saved = await runtimeRequest<StoredMessage>('message.append', { conversationId, role: 'assistant', content: answer, modelId: model });
      setMessages((current) => current.map((item) => item.id === 'agent-streaming-assistant' ? saved : item));
      setConversations((current) => current.map((item) => item.id === conversationId ? { ...item, title: item.title === 'New conversation' && userMessage ? userMessage.content.slice(0, 58) : item.title, updatedAt: new Date().toISOString() } : item).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
      setCanRetry(false);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setChatError(message);
      setCanRetry(!cancelledByUser.current);
      setMessages((current) => current.filter((item) => item.id !== 'agent-streaming-assistant'));
    } finally { setSending(false); setActiveRunId(''); setPendingMcpApproval(null); }
  };

  const sendMessage = async () => {
    const content = prompt.trim();
    if (!content) return;
    setPrompt('');
    await runAgent(content, true);
  };

  const resolveMcpApproval = async (approved: boolean) => {
    if (!pendingMcpApproval) return;
    const approvalId = pendingMcpApproval.approvalId;
    setPendingMcpApproval(null);
    try { await invoke('runtime_notify', { method: 'mcp.approval.resolve', params: { approvalId, approved } }); }
    catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
  };

  const stopAgent = async () => {
    if (!activeRunId) return;
    cancelledByUser.current = true;
    try { await invoke('agent_cancel', { runId: activeRunId }); }
    catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
  };

  const modeDescription: Record<AgentMode, string> = {
    ask: 'Discussion and answers · no file changes',
    plan: 'Inspect files and produce a plan · read-only',
    code: 'Implement focused changes · workspace writes with backup',
    agent: 'Complete multi-step work · workspace writes with backup',
    debug: 'Diagnose issues using evidence · read-only by default',
  };

  return <div className="chat-page">
    <div className="eyebrow">PHASE 3 · SINGLE AGENT + MCP <span className="eyebrow-line" /></div>
    <div className="chat-heading"><div><h1>AI Agent</h1><p className="page-lede">A bounded agent loop with workspace tools and approved local MCP capabilities.</p></div><button className="button button-quiet" onClick={() => void createConversation()}><Plus size={14} /> New chat</button></div>
    {!apiConfigured && <div className="chat-setup-banner"><div className="setup-banner-icon"><KeyRound size={19} /></div><div><strong>Connect RelayRouter to start</strong><span>Your API key is stored in Windows Credential Manager.</span></div><button className="button button-primary" onClick={onOpenSettings}>Configure provider <ArrowRight size={14} /></button></div>}
    <div className="agent-controls panel">
      <div className="agent-control-group"><label htmlFor="agent-mode">WORK MODE</label><select id="agent-mode" value={mode} onChange={(event) => void changeMode(event.target.value as AgentMode)} disabled={sending}><option value="ask">Ask</option><option value="plan">Plan</option><option value="code">Code</option><option value="agent">Agent</option><option value="debug">Debug</option></select><span>{modeDescription[mode]}</span></div>
      <div className="agent-control-group workspace-input-group"><label htmlFor="agent-workspace">ACTIVE WORKSPACE</label><div><input id="agent-workspace" value={workspaceInput} onChange={(event) => setWorkspaceInput(event.target.value)} placeholder="D:\\Development\\MyProject" disabled={sending} /><button className="button button-quiet" onClick={() => void saveWorkspace()} disabled={workspaceBusy || sending || !workspaceInput.trim()}>{workspaceBusy ? 'Checking…' : 'Set folder'}</button></div><span>{settings.workspaceRoot ? `Tools are scoped to ${settings.workspaceRoot}` : 'Set a folder to enable workspace file tools.'}</span></div>
    </div>
    <div className="chat-workspace">
      <aside className="conversation-rail"><div className="conversation-rail-title"><span>HISTORY</span><span>{conversations.length}</span></div>{conversations.map((conversation) => <button key={conversation.id} className={`conversation-item ${activeConversationId === conversation.id ? 'active' : ''}`} onClick={() => void selectConversation(conversation.id)}><MessageSquareText size={14} /><span>{conversation.title}</span></button>)}</aside>
      <section className="chat-panel">
        <div className="chat-toolbar"><div className="chat-toolbar-label"><span className="status-dot" />{apiConfigured ? `AGENT · ${mode.toUpperCase()}` : 'PROVIDER NOT CONFIGURED'}</div><div className="model-picker-wrap"><input className="model-search" value={modelSearch} onChange={(event) => setModelSearch(event.target.value)} placeholder="Filter models…" aria-label="Filter models" /><select aria-label="Select model" value={model} onChange={(event) => { setModel(event.target.value); void onSaveDefaultModel(event.target.value); }} disabled={!apiConfigured || models.length === 0 || sending}><option value="">Select model</option>{model && !filteredModels.some((item) => item.id === model) && <option value={model}>{model}</option>}{filteredModels.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}</select><button className="icon-button small" onClick={() => void loadModels()} disabled={!apiConfigured || loadingModels || sending} title="Refresh models"><RefreshCw size={14} className={loadingModels ? 'spin' : ''} /></button></div></div>
        {contextInfo && <div className="context-inspector"><span><Database size={12} /> {contextInfo.includedMessages} messages</span><span>~{contextInfo.estimatedTokens.toLocaleString()} tokens</span><span>{contextInfo.availableTools.length} tools available</span>{contextInfo.workspaceRoot && <code>{contextInfo.workspaceRoot}</code>}</div>}
        <div className="chat-messages" ref={scrollRef}>
          {loading ? <div className="chat-empty"><RefreshCw className="spin" size={21} /><strong>Loading conversations…</strong></div> : messages.length === 0 ? <div className="chat-empty"><div className="chat-empty-mark"><Bot size={23} /></div><strong>What should the agent work on?</strong><span>Choose a mode and model. Code and Agent modes can create or update text files in the active workspace.</span>{!apiConfigured && <button className="text-action" onClick={onOpenSettings}>Set up your API key <ArrowRight size={13} /></button>}</div> : messages.map((item) => <div className={`message-row ${item.role}`} key={item.id}><div className="message-avatar">{item.role === 'assistant' ? <Sparkles size={15} /> : 'U'}</div><div className="message-content"><div className="message-meta"><strong>{item.role === 'assistant' ? 'RelayDesk' : 'You'}</strong><span>{item.modelId || (item.role === 'user' ? 'USER' : '')}</span></div><div className="message-text">{item.content || (item.id === 'agent-streaming-assistant' ? <span className="stream-cursor" /> : '')}</div></div></div>)}
          {activities.length > 0 && <div className="agent-activity-panel"><div className="agent-activity-title"><Activity size={13} /> AGENT ACTIVITY <span>{activities.length} EVENTS</span></div>{activities.map((activity) => <div className={`agent-activity-row ${activity.ok === false ? 'failed' : ''}`} key={activity.id}><span className="agent-activity-marker" /> <div><strong>{activity.label}</strong><code>{activity.detail}</code></div></div>)}</div>}
        </div>
        {pendingMcpApproval && <section className="mcp-approval-card"><div className="mcp-approval-heading"><AlertTriangle size={17} /><div><strong>External tool approval required</strong><span>{pendingMcpApproval.serverName} · {pendingMcpApproval.toolName}</span></div></div><pre>{JSON.stringify(pendingMcpApproval.arguments, null, 2)}</pre><p>This call will run in a separate local MCP process. Review the arguments before approving.</p><div className="mcp-approval-actions"><button className="button button-danger" onClick={() => void resolveMcpApproval(false)}>Deny</button><button className="button button-primary" onClick={() => void resolveMcpApproval(true)}><ShieldCheck size={14} /> Approve this call once</button></div></section>}
        {chatError && <div className="chat-error"><span>{chatError}</span>{canRetry && !sending && <button className="button button-quiet" onClick={() => void runAgent(lastPrompt, false)}>Retry</button>}<button onClick={() => setChatError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
        <div className="chat-composer"><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder={apiConfigured ? 'Describe the task for your agent… (Enter to send, Shift + Enter for newline)' : 'Configure a RelayRouter API key to start…'} disabled={!apiConfigured || sending} rows={2} /><div className="composer-footer"><span><LockKeyhole size={12} /> {mode === 'code' || mode === 'agent' ? 'Workspace writes are backed up' : 'Read-only workspace access'}</span>{sending ? <button className="button button-danger" onClick={() => void stopAgent()}><X size={14} /> Stop agent</button> : <button className="button button-primary" onClick={() => void sendMessage()} disabled={!prompt.trim() || !apiConfigured || !model}><Send size={14} /> Run agent</button>}</div></div>
      </section>
    </div>
  </div>;
}

function McpPage({ onToast }: { onToast: (message: string) => void }) {
  const [servers, setServers] = useState<McpServerItem[]>([]);
  const [tools, setTools] = useState<McpToolItem[]>([]);
  const [events, setEvents] = useState<McpEventItem[]>([]);
  const [selectedServerId, setSelectedServerId] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const [name, setName] = useState('');
  const [command, setCommand] = useState('node');
  const [argsJson, setArgsJson] = useState('[]');
  const [cwd, setCwd] = useState('');
  const [envKeysText, setEnvKeysText] = useState('');
  const [secretInputs, setSecretInputs] = useState<Record<string, string>>({});
  const [secretStatus, setSecretStatus] = useState<Record<string, boolean>>({});
  const [configPath, setConfigPath] = useState('');
  const [mcpConfigPath, setMcpConfigPath] = useState('');
  const [mcpConfigContent, setMcpConfigContent] = useState('{\n  \"mcpServers\": {}\n}');
  const [mcpConfigDirty, setMcpConfigDirty] = useState(false);
  const [mcpConfigFeedback, setMcpConfigFeedback] = useState('');
  const [preview, setPreview] = useState<McpPreview | null>(null);
  const [toolArgs, setToolArgs] = useState<Record<string, string>>({});
  const [toolResults, setToolResults] = useState<Record<string, string>>({});
  const [expandedTool, setExpandedTool] = useState('');

  const selectedServer = servers.find((server) => server.id === selectedServerId) ?? null;
  const selectedTools = tools.filter((tool) => tool.serverId === selectedServerId);

  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const [nextServers, nextTools, nextEvents, nextConfig] = await Promise.all([
        runtimeRequest<McpServerItem[]>('mcp.servers.list'),
        runtimeRequest<McpToolItem[]>('mcp.tools.list'),
        runtimeRequest<McpEventItem[]>('mcp.events.list', { limit: 40 }),
        runtimeRequest<McpConfigFile>('mcp.config.get'),
      ]);
      setServers(nextServers);
      setTools(nextTools);
      setEvents(nextEvents);
      if (!mcpConfigDirty) { setMcpConfigPath(nextConfig.path); setMcpConfigContent(nextConfig.content); }
      if (selectedServerId && !nextServers.some((server) => server.id === selectedServerId)) setSelectedServerId('');
      if (!selectedServerId && nextServers.length) setSelectedServerId(nextServers[0]!.id);
      setError('');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  }, [selectedServerId, mcpConfigDirty]);

  useEffect(() => { void refresh(); }, [refresh]);
  useEffect(() => {
    let active = true;
    const check = async () => {
      if (!selectedServer) { setSecretStatus({}); return; }
      const entries = await Promise.all(selectedServer.envKeys.map(async (key) => [key, await invoke<boolean>('mcp_secret_status', { serverId: selectedServer.id, key })] as const));
      if (active) setSecretStatus(Object.fromEntries(entries));
    };
    void check().catch((reason) => active && setError(reason instanceof Error ? reason.message : String(reason)));
    return () => { active = false; };
  }, [selectedServerId, servers]);

  const createServer = async () => {
    setBusyId('create'); setError('');
    try {
      const parsedArgs: unknown = JSON.parse(argsJson || '[]');
      if (!Array.isArray(parsedArgs) || parsedArgs.some((item) => typeof item !== 'string')) throw new Error('Arguments must be a JSON array of strings.');
      const envKeys = [...new Set(envKeysText.split(/[\n,;]/).map((item) => item.trim()).filter(Boolean))];
      const created = await runtimeRequest<McpServerItem>('mcp.server.create', { name, command, args: parsedArgs, cwd: cwd.trim(), envKeys });
      setSelectedServerId(created.id); setName(''); setArgsJson('[]'); setCwd(''); setEnvKeysText('');
      setSecretInputs({});
      await refresh();
      setSelectedServerId(created.id);
      onToast(`Added MCP server: ${created.name}`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const saveSecret = async (key: string) => {
    if (!selectedServer) return;
    const value = secretInputs[key] ?? '';
    if (!value.trim()) { setError(`Enter a value for ${key} first.`); return; }
    setBusyId(`secret:${key}`); setError('');
    try {
      await invoke('mcp_secret_save', { serverId: selectedServer.id, key, value });
      setSecretInputs((current) => ({ ...current, [key]: '' }));
      setSecretStatus((current) => ({ ...current, [key]: true }));
      onToast(`${key} saved in Windows Credential Manager.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const removeSecret = async (key: string) => {
    if (!selectedServer) return;
    try { await invoke('mcp_secret_delete', { serverId: selectedServer.id, key }); setSecretStatus((current) => ({ ...current, [key]: false })); onToast(`${key} removed.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const connectServer = async (server: McpServerItem) => {
    setBusyId(server.id); setError('');
    try {
      const result = await invoke<{ status: string; toolsCount: number; protocolVersion: string }>('mcp_server_connect', { serverId: server.id });
      await refresh();
      onToast(`Connected ${server.name}. Discovered ${result.toolsCount} tools (${result.protocolVersion}).`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); await refresh(); }
    finally { setBusyId(''); }
  };

  const disconnectServer = async (server: McpServerItem) => {
    setBusyId(server.id);
    try { await runtimeRequest('mcp.server.disconnect', { serverId: server.id }); await refresh(); onToast(`${server.name} disconnected.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const toggleServer = async (server: McpServerItem) => {
    setBusyId(server.id);
    try { await runtimeRequest('mcp.server.enable', { serverId: server.id, enabled: !server.enabled }); await refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const deleteServer = async (server: McpServerItem) => {
    if (!window.confirm(`Remove ${server.name} and its saved environment secrets?`)) return;
    setBusyId(server.id);
    try { await invoke('mcp_server_delete', { serverId: server.id }); await refresh(); onToast(`${server.name} removed.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const refreshTools = async (server: McpServerItem) => {
    setBusyId(server.id);
    try { await runtimeRequest('mcp.server.refresh', { serverId: server.id }); await refresh(); onToast(`Tools refreshed for ${server.name}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const setPermission = async (tool: McpToolItem, patch: { enabled?: boolean; approvalRequired?: boolean }) => {
    try { await runtimeRequest('mcp.tool.permission', { serverId: tool.serverId, toolName: tool.name, ...patch }); await refresh(); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
  };

  const runManualTool = async (tool: McpToolItem) => {
    setBusyId(`tool:${tool.id}`); setError('');
    try {
      const args = JSON.parse(toolArgs[tool.id] || '{}');
      if (!args || typeof args !== 'object' || Array.isArray(args)) throw new Error('Tool arguments must be a JSON object.');
      const result = await runtimeRequest<unknown>('mcp.tool.call', { serverId: tool.serverId, toolName: tool.name, arguments: args, confirmed: true });
      setToolResults((current) => ({ ...current, [tool.id]: JSON.stringify(result, null, 2).slice(0, 8000) }));
    } catch (reason) { setToolResults((current) => ({ ...current, [tool.id]: reason instanceof Error ? reason.message : String(reason) })); }
    finally { setBusyId(''); }
  };

  const previewClaude = async () => {
    setBusyId('claude-preview'); setError('');
    try { const result = await runtimeRequest<McpPreview>('mcp.claude.preview', { path: configPath.trim() }); setPreview(result); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); setPreview(null); }
    finally { setBusyId(''); }
  };

  const applyClaude = async () => {
    if (!preview) return;
    setBusyId('claude-apply'); setError('');
    try {
      const result = await runtimeRequest<{ imported: number }>('mcp.claude.apply', { servers: preview.servers });
      setPreview(null); await refresh(); onToast(`Imported ${result.imported} MCP server configurations. Re-enter any required environment secrets before connecting.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const loadMcpConfig = async () => {
    setBusyId('config-load'); setError('');
    try {
      const file = await runtimeRequest<McpConfigFile>('mcp.config.get');
      setMcpConfigPath(file.path); setMcpConfigContent(file.content); setMcpConfigDirty(false); setMcpConfigFeedback(`Loaded ${file.serverCount} server(s) from disk.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const validateMcpConfig = async () => {
    setBusyId('config-validate'); setError('');
    try {
      const result = await runtimeRequest<{ valid: boolean; serverCount: number; added: number; updated: number; removed: string[] }>('mcp.config.validate', { content: mcpConfigContent });
      setMcpConfigFeedback(`Valid JSON · ${result.serverCount} server(s) · ${result.added} new · ${result.updated} update · ${result.removed.length} removal(s).`);
      onToast('MCP configuration is valid.');
    } catch (reason) { setMcpConfigFeedback('Validation failed.'); setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  const saveMcpConfig = async () => {
    setBusyId('config-save'); setError('');
    try {
      const result = await runtimeRequest<{ saved?: boolean; needsConfirmation?: boolean; added?: number; updated?: number; removed?: string[]; removedSecrets?: Array<{ serverId: string; key: string }>; path?: string }>('mcp.config.save', { content: mcpConfigContent });
      let finalResult = result;
      if (result.needsConfirmation) {
        const names = result.removed?.join(', ') || 'existing servers';
        if (!window.confirm(`The config omits ${result.removed?.length ?? 0} existing server(s): ${names}. Saving will remove them from RelayDesk and disconnect them. Continue?`)) return;
        finalResult = await runtimeRequest<typeof result>('mcp.config.save', { content: mcpConfigContent, confirmRemoveMissing: true });
      }
      for (const item of finalResult.removedSecrets ?? []) {
        await invoke('mcp_secret_delete', { serverId: item.serverId, key: item.key }).catch(() => undefined);
      }
      setMcpConfigDirty(false);
      setMcpConfigFeedback(`Saved · ${finalResult.added ?? 0} added · ${finalResult.updated ?? 0} updated · ${finalResult.removed?.length ?? 0} removed.`);
      await refresh();
      onToast('MCP config saved and synchronized with the server manager. Reconnect servers whose command or arguments changed.');
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };

  return <div className="mcp-page">
    <div className="eyebrow">PHASE 4 · LOCAL TOOL CONNECTIVITY <span className="eyebrow-line" /></div>
    <div className="chat-heading"><div><h1>MCP servers</h1><p className="page-lede">Connect local tool providers, inspect capabilities, and decide which tools your Agent may use.</p></div><button className="button button-quiet" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
    <section className="mcp-summary-grid"><div className="panel mcp-summary-card"><span>CONFIGURED SERVERS</span><strong>{servers.length}</strong><small>Local stdio processes</small></div><div className="panel mcp-summary-card"><span>CONNECTED</span><strong>{servers.filter((server) => server.status === 'connected').length}</strong><small>Ready for tool discovery</small></div><div className="panel mcp-summary-card"><span>AVAILABLE TO AGENT</span><strong>{tools.filter((tool) => tool.enabled && servers.some((server) => server.id === tool.serverId && server.enabled && server.status === 'connected')).length}</strong><small>Connected tools enabled for Agent</small></div></section>
    {error && <div className="chat-error"><span>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
    <div className="mcp-layout">
      <div className="mcp-main-column">
        <section className="panel mcp-config-panel">
          <div className="panel-heading"><div><div className="section-kicker">SINGLE SOURCE OF MCP SERVER CONFIG</div><h3>mcp_config.json</h3><small className="mcp-config-path">{mcpConfigPath || 'Loading configuration path…'}</small></div><span className="mini-chip">JSON</span></div>
          <p className="mcp-config-help">Edit all local MCP server commands, arguments, working directories, and environment key references in one file, similar to Claude Desktop's config.</p>
          <textarea className="form-input mcp-config-editor" value={mcpConfigContent} spellCheck={false} onChange={(event) => { setMcpConfigContent(event.target.value); setMcpConfigDirty(true); }} />
          <div className="mcp-config-toolbar"><span>{mcpConfigDirty ? 'Unsaved changes' : 'In sync with disk'}{mcpConfigFeedback ? ` · ${mcpConfigFeedback}` : ''}</span><div><button className="button button-quiet" onClick={() => void loadMcpConfig()} disabled={busyId.startsWith('config-')}><RefreshCw size={13} /> Reload</button><button className="button button-quiet" onClick={() => void validateMcpConfig()} disabled={busyId.startsWith('config-')}>Validate</button><button className="button button-primary" onClick={() => void saveMcpConfig()} disabled={!mcpConfigDirty || busyId.startsWith('config-')}><Check size={13} /> Save & Sync</button></div></div>
          <div className="mcp-config-security"><ShieldCheck size={14} /><span>Never paste secret values into this file. Use <code>${'{'}secret:API_KEY{'}'}</code>; enter the real value in the server's Credential Manager section. Claude config imports are converted to secure references.</span></div>
        </section>
        <section className="panel mcp-form-panel">
          <div className="panel-heading"><div><div className="section-kicker">ADD A LOCAL SERVER</div><h3>New MCP connection</h3></div><span className="mini-chip">STDIO</span></div>
          <div className="mcp-form-grid">
            <label>Display name<input className="form-input" value={name} onChange={(event) => setName(event.target.value)} placeholder="Blender tools" /></label>
            <label>Command<input className="form-input" value={command} onChange={(event) => setCommand(event.target.value)} placeholder="node" /></label>
            <label className="mcp-wide">Arguments (JSON array)<textarea className="form-input mcp-textarea" value={argsJson} onChange={(event) => setArgsJson(event.target.value)} rows={3} spellCheck={false} placeholder='["C:\\path\\to\\server.js"]' /></label>
            <label className="mcp-wide">Working directory (optional)<input className="form-input" value={cwd} onChange={(event) => setCwd(event.target.value)} placeholder="D:\\Development\\MyProject" /></label>
            <label className="mcp-wide">Environment variable names (comma separated)<input className="form-input" value={envKeysText} onChange={(event) => setEnvKeysText(event.target.value)} placeholder="BLENDER_API_TOKEN, API_KEY" /><small>Values are entered after adding the server and saved to Windows Credential Manager.</small></label>
          </div>
          <div className="mcp-form-footer"><span><ShieldCheck size={13} /> Shell execution is disabled. Configure an executable and argument list.</span><button className="button button-primary" onClick={() => void createServer()} disabled={busyId === 'create' || !name.trim() || !command.trim()}><Plus size={14} /> {busyId === 'create' ? 'Adding…' : 'Add server'}</button></div>
          <p className="mcp-footnote">On Windows, npm/npx commands are usually launched through <code>cmd.exe</code> with arguments such as <code>["/c", "npx", "-y", "package-name"]</code>. RelayDesk does not enable shell mode.</p>
        </section>

        <section className="panel mcp-server-panel">
          <div className="panel-heading"><div><div className="section-kicker">SERVER LIFECYCLE</div><h3>Configured servers</h3></div><span className="activity-count">{servers.length} SERVERS</span></div>
          {loading ? <div className="chat-empty"><RefreshCw size={18} className="spin" />Loading MCP servers…</div> : servers.length === 0 ? <div className="empty-activity"><Network size={20} /><strong>No MCP servers configured</strong><span>Add a local stdio server or import your Claude Desktop configuration.</span></div> : <div className="mcp-server-list">{servers.map((server) => <article key={server.id} className={`mcp-server-row ${selectedServerId === server.id ? 'selected' : ''}`}>
            <button className="mcp-server-select" onClick={() => setSelectedServerId(server.id)}><span className={`mcp-status-dot ${server.status}`} /><span><strong>{server.name}</strong><small>{server.command} {server.args.join(' ')}</small><em>{server.status.toUpperCase()} {server.protocolVersion ? `· ${server.protocolVersion}` : ''}</em></span></button>
            <div className="mcp-server-actions">{server.status === 'connected' ? <button className="icon-button small" title="Disconnect" onClick={() => void disconnectServer(server)} disabled={busyId === server.id}><Power size={14} /></button> : <button className="button button-quiet" onClick={() => void connectServer(server)} disabled={busyId === server.id || !server.enabled}>{busyId === server.id ? 'Connecting…' : 'Connect'}</button>}<button className="icon-button small" title="Enable or disable server" onClick={() => void toggleServer(server)} disabled={busyId === server.id}>{server.enabled ? <Check size={14} /> : <X size={14} />}</button><button className="icon-button small danger-icon" title="Remove server" onClick={() => void deleteServer(server)} disabled={busyId === server.id}><Trash2 size={14} /></button></div>
          </article>)}</div>}
        </section>

        {selectedServer && <section className="panel mcp-detail-panel">
          <div className="panel-heading"><div><div className="section-kicker">SERVER DETAILS</div><h3>{selectedServer.name}</h3></div><span className={`provider-state ${selectedServer.status === 'connected' ? 'connected' : ''}`}><i />{selectedServer.status.toUpperCase()}</span></div>
          <div className="mcp-command-line"><code>{selectedServer.command} {selectedServer.args.join(' ')}</code><button className="button button-quiet" onClick={() => void refreshTools(selectedServer)} disabled={selectedServer.status !== 'connected' || busyId === selectedServer.id}><RefreshCw size={13} /> Refresh tools</button></div>
          {selectedServer.lastError && <div className="mcp-last-error"><AlertTriangle size={13} />{selectedServer.lastError}</div>}
          {selectedServer.envKeys.length > 0 && <div className="mcp-secrets"><div className="section-kicker">ENVIRONMENT SECRETS · WINDOWS CREDENTIAL MANAGER</div>{selectedServer.envKeys.map((key) => <div className="mcp-secret-row" key={key}><div><strong>{key}</strong><small>{secretStatus[key] ? 'Secret saved locally' : 'Secret not configured'}</small></div><input className="form-input" type="password" autoComplete="new-password" placeholder={secretStatus[key] ? 'Enter a new value to replace' : 'Enter secret value'} value={secretInputs[key] ?? ''} onChange={(event) => setSecretInputs((current) => ({ ...current, [key]: event.target.value }))} /><button className="button button-quiet" onClick={() => void saveSecret(key)} disabled={busyId === `secret:${key}` || !(secretInputs[key] ?? '').trim()}>Save</button>{secretStatus[key] && <button className="icon-button small danger-icon" onClick={() => void removeSecret(key)} title="Remove saved secret"><Trash2 size={13} /></button>}</div>)}</div>}
          <div className="mcp-tools-heading"><div><div className="section-kicker">DISCOVERED CAPABILITIES</div><h3>Tools ({selectedTools.length})</h3></div><span className="subtle-meta">Agent tools are opt-in</span></div>
          {selectedServer.status !== 'connected' ? <div className="empty-activity"><Power size={19} /><strong>Connect this server to discover tools</strong><span>Tool definitions are fetched from the running MCP process.</span></div> : selectedTools.length === 0 ? <div className="empty-activity"><Wrench size={19} /><strong>No tools discovered</strong><span>Refresh the connection or check the server logs.</span></div> : <div className="mcp-tool-list">{selectedTools.map((tool) => <article className="mcp-tool-card" key={tool.id}>
            <div className="mcp-tool-top"><div><strong>{tool.title || tool.name}</strong><code>{tool.name}</code><p>{tool.description || 'No description supplied by the MCP server.'}</p></div><span className={`mini-chip ${tool.enabled ? 'active' : ''}`}>{tool.enabled ? 'AGENT ENABLED' : 'DISABLED'}</span></div>
            <div className="mcp-tool-controls"><label className="mcp-toggle-label"><input type="checkbox" checked={tool.enabled} onChange={(event) => void setPermission(tool, { enabled: event.target.checked })} /> Available to Agent</label><label className="mcp-toggle-label"><input type="checkbox" checked={tool.approvalRequired} onChange={(event) => void setPermission(tool, { approvalRequired: event.target.checked })} /> Require approval</label><button className="button button-quiet" onClick={() => setExpandedTool(expandedTool === tool.id ? '' : tool.id)}><Wrench size={13} /> Test tool</button></div>
            {expandedTool === tool.id && <div className="mcp-tool-test"><label>Arguments (JSON object)<textarea className="form-input mcp-textarea" rows={3} spellCheck={false} value={toolArgs[tool.id] ?? '{}'} onChange={(event) => setToolArgs((current) => ({ ...current, [tool.id]: event.target.value }))} /></label><button className="button button-primary" onClick={() => void runManualTool(tool)} disabled={busyId === `tool:${tool.id}` || selectedServer.status !== 'connected'}>{busyId === `tool:${tool.id}` ? 'Running…' : 'Run once'}</button>{toolResults[tool.id] && <pre className="mcp-tool-result">{toolResults[tool.id]}</pre>}</div>}
          </article>)}</div>}
        </section>}
      </div>

      <aside className="mcp-side-column">
        <section className="panel mcp-import-panel"><div className="section-kicker">MIGRATION</div><h3>Import Claude Desktop</h3><p>Preview <code>claude_desktop_config.json</code> and import supported local stdio servers.</p><label>Configuration path (optional)<input className="form-input" value={configPath} onChange={(event) => setConfigPath(event.target.value)} placeholder="Auto-detect from %APPDATA%" /></label><button className="button button-primary full-width" onClick={() => void previewClaude()} disabled={busyId === 'claude-preview'}><FileJson size={14} /> {busyId === 'claude-preview' ? 'Reading…' : 'Preview configuration'}</button>{preview && <div className="mcp-import-preview"><strong>{preview.fileName}</strong><small>{preview.importableCount} of {preview.totalEntries} entries can be imported.</small>{preview.servers.map((server) => <div className="mcp-import-row" key={server.name}><Check size={13} /><span><strong>{server.name}</strong><small>{server.command} · {server.envKeys.length} environment keys</small></span></div>)}<p>Secret values are deliberately excluded. Re-enter environment secrets after import.</p><div className="mcp-form-footer"><button className="button button-quiet" onClick={() => setPreview(null)}>Cancel</button><button className="button button-primary" onClick={() => void applyClaude()} disabled={busyId === 'claude-apply' || preview.importableCount === 0}>Import {preview.importableCount}</button></div></div>}</section>
        <section className="panel mcp-log-panel"><div className="panel-heading"><div><div className="section-kicker">AUDIT TRAIL</div><h3>MCP activity</h3></div><span className="activity-count">{events.length}</span></div>{events.length === 0 ? <div className="empty-activity"><Activity size={18} /><strong>No MCP activity</strong><span>Connections and tool calls are recorded locally.</span></div> : <div className="mcp-event-list">{events.slice(0, 30).map((event) => <div className="mcp-event-row" key={event.id}><span className="mcp-event-dot" /><div><strong>{event.type}</strong><small>{event.summary}</small><time>{new Date(event.createdAt).toLocaleString()}</time></div></div>)}</div>}</section>
        <section className="panel mcp-security-note"><ShieldCheck size={17} /><div><strong>Permission by default</strong><p>New tools are disabled for Agent and require approval. Uncheck approval only for tools you explicitly trust.</p></div></section>
      </aside>
    </div>
  </div>;
}

function AgentRunsPage({ onOpenChat }: { onOpenChat: () => void }) {
  const [runs, setRuns] = useState<AgentRunItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const refresh = useCallback(async () => {
    setLoading(true);
    try { setRuns(await runtimeRequest<AgentRunItem[]>('agent.runs.list')); setError(''); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  return <div className="module-page agent-runs-page"><div className="module-hero-icon"><Bot size={24} /></div><div className="eyebrow">PHASE 3 · EXECUTION HISTORY <span className="eyebrow-line" /></div><h1>Agent runs</h1><p className="page-lede">Recent single-agent executions, including their mode, model, status, and final summary.</p><div className="agent-runs-actions"><button className="button button-primary" onClick={onOpenChat}><MessageSquareText size={14} /> Open AI Agent</button><button className="button button-quiet" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>{error && <div className="chat-error">{error}</div>}<section className="panel agent-runs-list">{loading ? <div className="chat-empty"><RefreshCw size={18} className="spin" />Loading runs…</div> : runs.length === 0 ? <div className="empty-activity"><Bot size={20} /><strong>No agent runs yet</strong><span>Start a task from AI Agent to see execution history here.</span></div> : runs.map((run) => <div className="agent-run-row" key={run.id}><div><strong>{run.mode.toUpperCase()} · {run.modelId}</strong><span>{new Date(run.createdAt).toLocaleString()} · {run.id.slice(0, 8)}</span><p>{run.summary || 'No summary recorded.'}</p></div><span className={`agent-run-status ${run.status}`}>{run.status}</span></div>)}</section></div>;
}

type ProviderTestResult = { ok: boolean; modelCount: number; sampleModels: string[] };

function SkillsPage({ onToast }: { onToast: (message: string) => void }) {
  const [skills, setSkills] = useState<SkillItem[]>([]);
  const [skillsDirectory, setSkillsDirectory] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [zipPath, setZipPath] = useState('');
  const [gitUrl, setGitUrl] = useState('');
  const [selectedSkill, setSelectedSkill] = useState('');
  const [skillDocument, setSkillDocument] = useState('');
  const [preview, setPreview] = useState<SkillSourcePreview | null>(null);
  const [selectedCandidates, setSelectedCandidates] = useState<string[]>([]);
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState('');
  const [error, setError] = useState('');
  const selected = skills.find((skill) => skill.name === selectedSkill) ?? null;
  const refresh = useCallback(async () => {
    setLoading(true);
    try {
      const result = await runtimeRequest<{ skills: SkillItem[]; skillsDirectory: string }>('skills.list');
      setSkills(result.skills); setSkillsDirectory(result.skillsDirectory);
      if (selectedSkill && !result.skills.some((skill) => skill.name === selectedSkill)) { setSelectedSkill(''); setSkillDocument(''); }
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  }, [selectedSkill]);
  useEffect(() => { void refresh(); }, [refresh]);

  const scan = async (method: 'folder' | 'zip' | 'git') => {
    const id = `scan-${method}`; setBusyId(id); setError(''); setPreview(null); setSelectedCandidates([]);
    try {
      const input = method === 'folder' ? { path: folderPath.trim() } : method === 'zip' ? { path: zipPath.trim() } : { url: gitUrl.trim() };
      const result = await runtimeRequest<SkillSourcePreview>(`skills.source.scan.${method}`, input);
      setPreview(result); setSelectedCandidates(result.candidates.filter((item) => !item.error).map((item) => item.id));
      onToast(`Found ${result.validCount} valid skill(s). Review and choose what to install.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  const cancelPreview = async () => {
    if (!preview) return;
    try { await runtimeRequest('skills.source.cancel', { scanId: preview.scanId }); }
    catch { /* Staging expires automatically; cancel is best effort. */ }
    setPreview(null); setSelectedCandidates([]);
  };
  const installSelected = async () => {
    if (!preview || !selectedCandidates.length) return;
    setBusyId('install-selected'); setError('');
    try {
      const result = await runtimeRequest<{ installed: Array<{ name: string }>; skipped: Array<{ name: string; error: string }> }>('skills.source.install', { scanId: preview.scanId, skillIds: selectedCandidates });
      const first = result.installed[0]?.name ?? '';
      setPreview(null); setSelectedCandidates([]); setSelectedSkill(first); setSkillDocument(''); await refresh();
      onToast(`Installed ${result.installed.length} skill(s). ${result.skipped.length} skipped.`);
      if (result.skipped.length) setError(result.skipped.map((item) => `${item.name}: ${item.error}`).join('\n'));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  const toggleCandidate = (id: string) => setSelectedCandidates((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  const toggleSkill = async (skill: SkillItem) => {
    setBusyId(`toggle-${skill.name}`); setError('');
    try { await runtimeRequest('skills.enable', { name: skill.name, enabled: !skill.enabled }); await refresh(); onToast(`${skill.name} ${skill.enabled ? 'disabled' : 'enabled'} for Agent discovery.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  const inspectSkill = async (skill: SkillItem) => {
    setBusyId(`inspect-${skill.name}`); setError('');
    try { const result = await runtimeRequest<{ content: string }>('skills.readme', { name: skill.name }); setSelectedSkill(skill.name); setSkillDocument(result.content); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  const updateSkill = async (skill: SkillItem) => {
    setBusyId(`update-${skill.name}`); setError('');
    try { await runtimeRequest('skills.update', { name: skill.name }); await refresh(); onToast(`Updated ${skill.name} from its original source.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  const refreshSkill = async (skill: SkillItem) => {
    setBusyId(`refresh-${skill.name}`); setError('');
    try { await runtimeRequest('skills.refresh', { name: skill.name }); await refresh(); onToast(`Refreshed metadata for ${skill.name}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  const removeSkill = async (skill: SkillItem) => {
    if (!window.confirm(`Remove skill "${skill.name}" and its installed files? The original source will not be deleted.`)) return;
    setBusyId(`remove-${skill.name}`); setError('');
    try { await runtimeRequest('skills.remove', { name: skill.name }); setSkillDocument(''); setSelectedSkill(''); await refresh(); onToast(`Removed skill ${skill.name}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusyId(''); }
  };
  return <div className="skills-page">
    <div className="eyebrow">PHASE 5 · SKILLS COLLECTIONS & WORKFLOWS <span className="eyebrow-line" /></div>
    <div className="chat-heading"><div><h1>Skills library</h1><p className="page-lede">Scan a complete folder, ZIP, or Git repository, preview every SKILL.md found, then choose what to install.</p></div><button className="button button-quiet" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
    {error && <div className="chat-error"><span style={{ whiteSpace: 'pre-wrap' }}>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
    <section className="skills-summary-grid">
      <div className="panel skills-summary-card"><span>INSTALLED</span><strong>{skills.length}</strong><small>Local skill packages</small></div>
      <div className="panel skills-summary-card"><span>ENABLED</span><strong>{skills.filter((skill) => skill.enabled).length}</strong><small>Metadata visible to Agent</small></div>
      <div className="panel skills-summary-card"><span>SKILL STORAGE</span><small className="skills-path">{skillsDirectory || 'Loading…'}</small></div>
    </section>
    <section className="panel skills-install-panel">
      <div className="panel-heading"><div><div className="section-kicker">SCAN SOURCE FIRST</div><h3>Import skills from a collection</h3></div><span className="mini-chip">MULTI-SKILL PREVIEW</span></div>
      <div className="skills-install-grid">
        <div className="skills-install-card"><div className="skills-install-title"><FolderKanban size={16} /><strong>Local folder</strong></div><p>Scan recursively for all SKILL.md files inside this folder.</p><input className="form-input" value={folderPath} onChange={(event) => setFolderPath(event.target.value)} placeholder="D:\\MyAutSkills\\skills" /><button className="button button-primary" onClick={() => void scan('folder')} disabled={!folderPath.trim() || busyId !== ''}>{busyId === 'scan-folder' ? 'Scanning…' : 'Scan folder'}</button></div>
        <div className="skills-install-card"><div className="skills-install-title"><FileCode2 size={16} /><strong>ZIP package</strong></div><p>Scan all nested skill folders in a ZIP; install only selected entries.</p><input className="form-input" value={zipPath} onChange={(event) => setZipPath(event.target.value)} placeholder="D:\\Downloads\\skills.zip" /><button className="button button-primary" onClick={() => void scan('zip')} disabled={!zipPath.trim() || busyId !== ''}>{busyId === 'scan-zip' ? 'Scanning…' : 'Scan ZIP'}</button></div>
        <div className="skills-install-card"><div className="skills-install-title"><Workflow size={16} /><strong>Git repository / GitHub URL</strong></div><p>Accepts repository URL, GitHub tree folder, blob SKILL.md, or raw SKILL.md URL.</p><input className="form-input" value={gitUrl} onChange={(event) => setGitUrl(event.target.value)} placeholder="https://github.com/DietrichGebert/ponytail/tree/main/skills" /><button className="button button-primary" onClick={() => void scan('git')} disabled={!gitUrl.trim() || busyId !== ''}>{busyId === 'scan-git' ? 'Downloading repository…' : 'Fetch & preview'}</button></div>
      </div>
      {preview && <section className="skills-preview-panel">
        <div className="panel-heading"><div><div className="section-kicker">SOURCE PREVIEW · {preview.sourceType.toUpperCase()}</div><h3>{preview.validCount} valid skills found</h3><small className="skills-path">{preview.sourceRef}</small></div><div className="skills-preview-summary">{selectedCandidates.length} selected / {preview.validCount}</div></div>
        <div className="skills-preview-toolbar"><button className="button button-quiet" onClick={() => setSelectedCandidates(preview.candidates.filter((item) => !item.error).map((item) => item.id))}>Select all valid</button><button className="button button-quiet" onClick={() => setSelectedCandidates([])}>Clear selection</button></div>
        <div className="skills-candidate-list">{preview.candidates.map((candidate) => <label className={`skills-candidate ${candidate.error ? 'invalid' : ''}`} key={candidate.id}>
          <input type="checkbox" checked={selectedCandidates.includes(candidate.id)} disabled={Boolean(candidate.error)} onChange={() => toggleCandidate(candidate.id)} />
          <span className="skills-candidate-copy"><strong>{candidate.name}</strong><small>{candidate.relativePath}</small><span>{candidate.error || candidate.description || 'No description available.'}</span></span>
          <span className={`mini-chip ${candidate.error ? '' : 'active'}`}>{candidate.error ? 'INVALID' : `v${candidate.version}`}</span>
        </label>)}</div>
        <div className="skills-preview-actions"><button className="button button-quiet" onClick={() => void cancelPreview()} disabled={busyId !== ''}>Cancel</button><button className="button button-primary" onClick={() => void installSelected()} disabled={!selectedCandidates.length || busyId !== ''}>{busyId === 'install-selected' ? 'Installing selected…' : `Install ${selectedCandidates.length} selected skill(s)`}</button></div>
      </section>}
      <div className="skills-security-note"><ShieldCheck size={14} /><span>Repositories and packages are first staged locally. Review skill metadata before installation or enabling. Scripts are stored as files and never executed automatically.</span></div>
    </section>
    <div className="skills-content-grid">
      <section className="panel skills-list-panel"><div className="panel-heading"><div><div className="section-kicker">LOCAL LIBRARY</div><h3>Installed skills</h3></div><span className="activity-count">{skills.length} SKILLS</span></div>
        {loading ? <div className="chat-empty"><RefreshCw size={18} className="spin" />Loading skills…</div> : skills.length === 0 ? <div className="empty-activity"><Sparkles size={20} /><strong>No skills installed</strong><span>Scan a folder, ZIP, or GitHub repository to add your first workflow.</span></div> : <div className="skills-list">{skills.map((skill) => <article className={`skills-item ${selectedSkill === skill.name ? 'selected' : ''}`} key={skill.id}>
          <div className="skills-item-main"><div className="skills-item-icon"><Sparkles size={16} /></div><div className="skills-item-copy"><strong>{skill.name}</strong><p>{skill.description}</p><small>{skill.sourceType.toUpperCase()} · v{skill.version} · {skill.checksum.slice(0, 10)}</small></div><label className="skills-toggle"><input type="checkbox" checked={skill.enabled} onChange={() => void toggleSkill(skill)} disabled={busyId !== ''} /> <span>{skill.enabled ? 'Enabled' : 'Disabled'}</span></label></div>
          <div className="skills-item-actions"><button className="button button-quiet" onClick={() => void inspectSkill(skill)} disabled={busyId !== ''}>View SKILL.md</button><button className="button button-quiet" onClick={() => void refreshSkill(skill)} disabled={busyId !== ''}>Refresh metadata</button><button className="button button-quiet" onClick={() => void updateSkill(skill)} disabled={busyId !== ''}>Update source</button><button className="icon-button small danger-icon" onClick={() => void removeSkill(skill)} title="Remove skill" disabled={busyId !== ''}><Trash2 size={13} /></button></div>
        </article>)}</div>}
      </section>
      <aside className="panel skills-detail-panel"><div className="section-kicker">SKILL INSPECTOR</div><h3>{selected?.name ?? 'Select a skill'}</h3>{selected ? <><p>{selected.description}</p><div className="skills-meta-row"><span>Compatibility</span><code>{selected.compatibility || 'Not declared'}</code></div><div className="skills-meta-row"><span>License</span><code>{selected.license || 'Not declared'}</code></div><div className="skills-meta-row"><span>Allowed tools</span><code>{selected.allowedTools || 'Not declared'}</code></div><div className="skills-meta-row"><span>Source</span><code>{selected.sourceRef}</code></div><div className="skills-meta-row"><span>Install path</span><code>{selected.path}</code></div></> : <p>Inspect a skill to view its metadata and full SKILL.md content.</p>}{skillDocument && <pre className="skills-document">{skillDocument}</pre>}</aside>
    </div>
  </div>;
}

function ExtensionsPage({ onToast }: { onToast: (message: string) => void }) {
  const [plugins, setPlugins] = useState<PluginItem[]>([]);
  const [pluginDirectory, setPluginDirectory] = useState('');
  const [folderPath, setFolderPath] = useState('');
  const [zipPath, setZipPath] = useState('');
  const [gitUrl, setGitUrl] = useState('');
  const [preview, setPreview] = useState<PluginSourcePreview | null>(null);
  const [selectedPluginIds, setSelectedPluginIds] = useState<string[]>([]);
  const [grants, setGrants] = useState<Record<string, string[]>>({});
  const [installSkills, setInstallSkills] = useState<string[]>([]);
  const [selectedPlugin, setSelectedPlugin] = useState('');
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState('');
  const [error, setError] = useState('');
  const [detail, setDetail] = useState<{ files: string[]; manifest: PluginItem['manifest']; dependencyStatus?: PluginItem['dependencyStatus'] } | null>(null);
  const refresh = useCallback(async () => {
    setLoading(true);
    try { const result = await runtimeRequest<{ plugins: PluginItem[]; pluginsDirectory: string }>('plugins.list'); setPlugins(result.plugins); setPluginDirectory(result.pluginsDirectory); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setLoading(false); }
  }, []);
  useEffect(() => { void refresh(); }, [refresh]);
  const scan = async (source: 'folder' | 'zip' | 'git') => {
    setBusy(`scan-${source}`); setError(''); setPreview(null); setSelectedPluginIds([]); setGrants({}); setInstallSkills([]);
    try {
      const params = source === 'folder' ? { path: folderPath.trim() } : source === 'zip' ? { path: zipPath.trim() } : { url: gitUrl.trim() };
      const result = await runtimeRequest<PluginSourcePreview>(`plugins.scan.${source}`, params);
      setPreview(result); setSelectedPluginIds(result.candidates.filter((item) => !item.error).map((item) => item.id));
      onToast(`Found ${result.validCount} valid plugin package(s). Review before installing.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const cancelPreview = async () => {
    if (!preview) return;
    try { await runtimeRequest('plugins.scan.cancel', { scanId: preview.scanId }); } catch { /* expires automatically */ }
    setPreview(null); setSelectedPluginIds([]);
  };
  const toggleGrant = (candidateId: string, permission: string) => setGrants((current) => {
    const values = current[candidateId] ?? [];
    return { ...current, [candidateId]: values.includes(permission) ? values.filter((item) => item !== permission) : [...values, permission] };
  });
  const installSelected = async () => {
    if (!preview || !selectedPluginIds.length) return;
    setBusy('install'); setError('');
    try {
      const skillNames = preview.candidates.filter((candidate) => selectedPluginIds.includes(candidate.id)).flatMap((candidate) => candidate.skillItems.map((item) => item.name)).filter((name) => installSkills.includes(name));
      const result = await runtimeRequest<{ installed: Array<{ id: string; name: string; version: string; installedSkills: string[] }>; failures: Array<{ id: string; error: string }> }>('plugins.install', { scanId: preview.scanId, pluginIds: selectedPluginIds, grants, installSkills: skillNames });
      setPreview(null); setSelectedPluginIds([]); setInstallSkills([]); await refresh();
      onToast(`Installed ${result.installed.length} plugin(s). ${result.failures.length} issue(s).`);
      if (result.failures.length) setError(result.failures.map((item) => `${item.id}: ${item.error}`).join('\n'));
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const togglePlugin = async (plugin: PluginItem) => {
    setBusy(plugin.id); setError('');
    try { await runtimeRequest('plugins.enable', { id: plugin.id, enabled: !plugin.enabled }); await refresh(); onToast(`${plugin.name} ${plugin.enabled ? 'disabled' : 'enabled'}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const inspectPlugin = async (plugin: PluginItem) => {
    setBusy(`inspect-${plugin.id}`); setError('');
    try { const result = await runtimeRequest<{ files: string[]; manifest: PluginItem['manifest']; dependencyStatus: PluginItem['dependencyStatus'] }>('plugins.inspect', { id: plugin.id }); setSelectedPlugin(plugin.id); setDetail(result); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const savePermissions = async (plugin: PluginItem, granted: string[]) => {
    setBusy(`permissions-${plugin.id}`); setError('');
    try { await runtimeRequest('plugins.permissions', { id: plugin.id, granted }); await refresh(); onToast(`Permissions updated for ${plugin.name}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const updatePlugin = async (plugin: PluginItem) => {
    setBusy(`update-${plugin.id}`); setError('');
    try {
      const result = await runtimeRequest<{ installed: Array<{ version: string }>; failures: Array<{ error: string }> }>('plugins.update', { id: plugin.id });
      await refresh();
      if (result.failures.length) setError(result.failures.map((item) => item.error).join('\n'));
      else onToast(`Updated ${plugin.name} to ${result.installed[0]?.version ?? 'the latest source version'}. Plugin remains disabled until you enable it.`);
    } catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const rollback = async (plugin: PluginItem) => {
    if (!window.confirm(`Roll back ${plugin.name} to its previous installed version? The plugin will be disabled afterward.`)) return;
    setBusy(`rollback-${plugin.id}`); setError('');
    try { const result = await runtimeRequest<{ version: string }>('plugins.rollback', { id: plugin.id }); await refresh(); onToast(`Rolled back ${plugin.name} to ${result.version}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const removePlugin = async (plugin: PluginItem) => {
    if (!window.confirm(`Uninstall ${plugin.name} and all retained versions? Separately installed skills will remain in Skills Library.`)) return;
    setBusy(`remove-${plugin.id}`); setError('');
    try { await runtimeRequest('plugins.remove', { id: plugin.id }); if (selectedPlugin === plugin.id) { setSelectedPlugin(''); setDetail(null); } await refresh(); onToast(`Removed ${plugin.name}.`); }
    catch (reason) { setError(reason instanceof Error ? reason.message : String(reason)); }
    finally { setBusy(''); }
  };
  const toggleSelectedPlugin = (id: string) => setSelectedPluginIds((current) => current.includes(id) ? current.filter((item) => item !== id) : [...current, id]);
  return <div className="skills-page">
    <div className="eyebrow">PHASE 5 · EXTENSION ECOSYSTEM <span className="eyebrow-line" /></div>
    <div className="chat-heading"><div><h1>Extension hub</h1><p className="page-lede">Install inspectable plugin packages that can bundle skills, MCP configuration, scripts, assets, and optional UI contributions.</p></div><button className="button button-quiet" onClick={() => void refresh()} disabled={loading}><RefreshCw size={14} className={loading ? 'spin' : ''} /> Refresh</button></div>
    {error && <div className="chat-error"><span style={{ whiteSpace: 'pre-wrap' }}>{error}</span><button onClick={() => setError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
    <section className="skills-summary-grid">
      <div className="panel skills-summary-card"><span>INSTALLED PLUGINS</span><strong>{plugins.length}</strong><small>Local extension packages</small></div>
      <div className="panel skills-summary-card"><span>ENABLED</span><strong>{plugins.filter((plugin) => plugin.enabled).length}</strong><small>Installed and enabled packages</small></div>
      <div className="panel skills-summary-card"><span>PLUGIN STORAGE</span><small className="skills-path">{pluginDirectory || 'Loading…'}</small></div>
    </section>
    <section className="panel skills-install-panel">
      <div className="panel-heading"><div><div className="section-kicker">PLUGIN INSTALLER</div><h3>Scan a plugin package</h3></div><span className="mini-chip">MANIFEST.JSON</span></div>
      <div className="skills-install-grid">
        <div className="skills-install-card"><div className="skills-install-title"><FolderKanban size={16} /><strong>Local folder</strong></div><p>Scan a plugin directory or collection containing manifest.json.</p><input className="form-input" value={folderPath} onChange={(event) => setFolderPath(event.target.value)} placeholder="D:\\Plugins\\my-plugin" /><button className="button button-primary" onClick={() => void scan('folder')} disabled={!folderPath.trim() || busy !== ''}>{busy === 'scan-folder' ? 'Scanning…' : 'Scan folder'}</button></div>
        <div className="skills-install-card"><div className="skills-install-title"><FileCode2 size={16} /><strong>ZIP package</strong></div><p>Preview the manifest and contributions before installation.</p><input className="form-input" value={zipPath} onChange={(event) => setZipPath(event.target.value)} placeholder="D:\\Downloads\\plugin.zip" /><button className="button button-primary" onClick={() => void scan('zip')} disabled={!zipPath.trim() || busy !== ''}>{busy === 'scan-zip' ? 'Scanning…' : 'Scan ZIP'}</button></div>
        <div className="skills-install-card"><div className="skills-install-title"><Workflow size={16} /><strong>Git repository</strong></div><p>Accepts repository and GitHub tree/blob paths.</p><input className="form-input" value={gitUrl} onChange={(event) => setGitUrl(event.target.value)} placeholder="https://github.com/user/plugin-repo/tree/main/plugin" /><button className="button button-primary" onClick={() => void scan('git')} disabled={!gitUrl.trim() || busy !== ''}>{busy === 'scan-git' ? 'Downloading…' : 'Fetch & preview'}</button></div>
      </div>
      {preview && <section className="skills-preview-panel">
        <div className="panel-heading"><div><div className="section-kicker">PLUGIN PREVIEW</div><h3>{preview.validCount} valid package(s) found</h3><small className="skills-path">{preview.sourceRef}</small></div><span className="skills-preview-summary">{selectedPluginIds.length} selected</span></div>
        <div className="skills-preview-toolbar"><button className="button button-quiet" onClick={() => setSelectedPluginIds(preview.candidates.filter((item) => !item.error).map((item) => item.id))}>Select all valid</button><button className="button button-quiet" onClick={() => setSelectedPluginIds([])}>Clear selection</button></div>
        <div className="skills-candidate-list">{preview.candidates.map((candidate) => <article className={`skills-candidate ${candidate.error ? 'invalid' : ''}`} key={candidate.id}>
          <label className="plugin-candidate-heading"><input type="checkbox" checked={selectedPluginIds.includes(candidate.id)} disabled={Boolean(candidate.error)} onChange={() => toggleSelectedPlugin(candidate.id)} /><span className="skills-candidate-copy"><strong>{candidate.manifest.name || candidate.relativePath}</strong><small>{candidate.manifest.id} · {candidate.manifest.version}</small><span>{candidate.error || candidate.manifest.description}</span></span></label>
          {!candidate.error && <div className="plugin-contributions"><span>MCP: {candidate.mcpFiles.length}</span><span>Skills: {candidate.skillItems.length}</span><span>Scripts: {candidate.scriptFiles.length}</span><span>Assets: {candidate.assetFiles.length}</span><span>UI: {candidate.uiFiles.length}</span></div>}
          {!candidate.error && selectedPluginIds.includes(candidate.id) && <div className="plugin-permission-review"><strong>Requested permissions — grant only what you trust</strong>{candidate.manifest.permissions.length ? candidate.manifest.permissions.map((permission) => <label key={permission}><input type="checkbox" checked={(grants[candidate.id] ?? []).includes(permission)} onChange={() => toggleGrant(candidate.id, permission)} /> {permission}</label>) : <small>No permissions requested.</small>}</div>}
          {!candidate.error && selectedPluginIds.includes(candidate.id) && candidate.skillItems.length > 0 && <div className="plugin-skill-review"><strong>Bundled skills — choose which to add to Skills Library</strong>{candidate.skillItems.map((skill) => <label key={skill.name}><input type="checkbox" checked={installSkills.includes(skill.name)} onChange={() => setInstallSkills((current) => current.includes(skill.name) ? current.filter((item) => item !== skill.name) : [...current, skill.name])} /> <span><b>{skill.name}</b><small>{skill.description}</small></span></label>)}</div>}
        </article>)}</div>
        <div className="skills-security-note"><ShieldCheck size={14} /><span>Plugin scripts will not execute on install. MCP configurations are shown as package contributions and are not auto-connected. UI extension files are stored but not dynamically loaded in this release.</span></div>
        <div className="skills-preview-actions"><button className="button button-quiet" onClick={() => void cancelPreview()} disabled={busy !== ''}>Cancel</button><button className="button button-primary" onClick={() => void installSelected()} disabled={!selectedPluginIds.length || busy !== ''}>{busy === 'install' ? 'Installing…' : `Install ${selectedPluginIds.length} selected plugin(s)`}</button></div>
      </section>}
    </section>
    <section className="panel skills-list-panel">
      <div className="panel-heading"><div><div className="section-kicker">INSTALLED EXTENSIONS</div><h3>Plugin library</h3></div><span className="activity-count">{plugins.length} PLUGINS</span></div>
      {loading ? <div className="chat-empty"><RefreshCw size={18} className="spin" />Loading plugins…</div> : plugins.length === 0 ? <div className="empty-activity"><Package size={20} /><strong>No plugins installed</strong><span>Scan a local folder, ZIP, or Git repository to install a plugin.</span></div> : <div className="skills-list">{plugins.map((plugin) => <article className={`skills-item ${selectedPlugin === plugin.id ? 'selected' : ''}`} key={plugin.id}>
        <div className="skills-item-main"><div className="skills-item-icon"><Package size={16} /></div><div className="skills-item-copy"><strong>{plugin.name}</strong><p>{plugin.description}</p><small>{plugin.id} · v{plugin.version} · {plugin.sourceType.toUpperCase()}</small></div><label className="skills-toggle"><input type="checkbox" checked={plugin.enabled} onChange={() => void togglePlugin(plugin)} disabled={busy !== ''} /> <span>{plugin.enabled ? 'Enabled' : 'Disabled'}</span></label></div>
        {plugin.dependencyStatus && !plugin.dependencyStatus.ready && <div className="plugin-dependency-warning"><AlertTriangle size={13} /><span>Missing dependencies: {[...plugin.dependencyStatus.missingCommands, ...plugin.dependencyStatus.missingSkills, ...plugin.dependencyStatus.missingMcpServers].join(', ')}</span></div>}
        <div className="skills-item-actions"><button className="button button-quiet" onClick={() => void inspectPlugin(plugin)} disabled={busy !== ''}>Inspect</button><button className="button button-quiet" onClick={() => void updatePlugin(plugin)} disabled={busy !== ''}>Update source</button><button className="button button-quiet" onClick={() => void rollback(plugin)} disabled={busy !== ''}>Rollback</button><button className="icon-button small danger-icon" onClick={() => void removePlugin(plugin)} title="Uninstall plugin" disabled={busy !== ''}><Trash2 size={13} /></button></div>
        {selectedPlugin === plugin.id && detail && <div className="plugin-detail-block"><strong>Dependencies</strong>{detail.dependencyStatus?.ready ? <small>All declared dependencies are available.</small> : <><small>Missing commands: {(detail.dependencyStatus?.missingCommands ?? []).join(', ') || 'none'}</small><small>Missing skills: {(detail.dependencyStatus?.missingSkills ?? []).join(', ') || 'none'}</small><small>Missing MCP servers: {(detail.dependencyStatus?.missingMcpServers ?? []).join(', ') || 'none'}</small></>}<strong>Permissions</strong>{plugin.manifest.permissions.length ? plugin.manifest.permissions.map((permission) => <label key={permission}><input type="checkbox" checked={plugin.grantedPermissions.includes(permission)} onChange={(event) => void savePermissions(plugin, event.target.checked ? [...plugin.grantedPermissions, permission] : plugin.grantedPermissions.filter((item) => item !== permission))} /> {permission}</label>) : <small>No permissions declared.</small>}<strong>Files ({detail.files.length})</strong><pre>{detail.files.slice(0, 80).join('\n')}</pre><small>Scripts are not run automatically. UI extensions are not loaded dynamically.</small></div>}
      </article>)}</div>}
    </section>
  </div>;
}

function SettingsPage({ settings, systemInfo, apiConfigured, onSave, onRefresh, onSaveApiKey, onDeleteApiKey, busy }: {
  settings: AppSettings;
  systemInfo: SystemInfo | null;
  apiConfigured: boolean;
  onSave: (patch: Partial<AppSettings>) => Promise<void>;
  onRefresh: () => void;
  onSaveApiKey: (apiKey: string, baseUrl: string) => Promise<void>;
  onDeleteApiKey: () => Promise<void>;
  busy: boolean;
}) {
  const [baseUrl, setBaseUrl] = useState(settings.providerBaseUrl);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showApiKey, setShowApiKey] = useState(false);
  const [providerBusy, setProviderBusy] = useState(false);
  const [providerFeedback, setProviderFeedback] = useState('');
  useEffect(() => setBaseUrl(settings.providerBaseUrl), [settings.providerBaseUrl]);

  const saveProviderKey = async () => {
    if (!apiKeyInput.trim()) { setProviderFeedback('Paste your API key first.'); return; }
    setProviderBusy(true);
    setProviderFeedback('');
    try { await onSaveApiKey(apiKeyInput.trim(), baseUrl.trim()); setApiKeyInput(''); setShowApiKey(false); setProviderFeedback('API key and Base URL saved securely.'); }
    catch (error) { setProviderFeedback(error instanceof Error ? error.message : String(error)); }
    finally { setProviderBusy(false); }
  };

  const testProvider = async () => {
    setProviderBusy(true);
    setProviderFeedback('Saving Base URL and checking the provider…');
    try {
      await onSave({ providerBaseUrl: baseUrl.trim().replace(/\/+$/, '') });
      const result = await runtimeRequest<ProviderTestResult>('provider.test', { baseUrl: baseUrl.trim().replace(/\/+$/, '') });
      setProviderFeedback(`Connection successful. ${result.modelCount} models are available to this API key.`);
    } catch (error) { setProviderFeedback(error instanceof Error ? error.message : String(error)); }
    finally { setProviderBusy(false); }
  };

  const removeProviderKey = async () => {
    setProviderBusy(true);
    try { await onDeleteApiKey(); setProviderFeedback('API key removed from Windows Credential Manager.'); }
    catch (error) { setProviderFeedback(error instanceof Error ? error.message : String(error)); }
    finally { setProviderBusy(false); }
  };

  return <div className="settings-page"><div className="eyebrow">PREFERENCES & PROVIDERS <span className="eyebrow-line" /></div><h1>Settings</h1><p className="page-lede">Configure the local application, connect RelayRouter, and manage your provider credential.</p>
    <div className="settings-layout"><div className="settings-main">
      <section className="panel settings-panel provider-settings-panel"><div className="settings-panel-title"><div className="settings-panel-icon"><KeyRound size={17} /></div><div><h3>AI provider · RelayRouter</h3><span>OpenAI-compatible API · model discovery · streaming chat.</span></div><span className={`provider-state ${apiConfigured ? 'connected' : ''}`}><i />{apiConfigured ? 'KEY SAVED' : 'NOT CONFIGURED'}</span></div>
        <div className="provider-form"><label htmlFor="provider-base-url">Base URL</label><input id="provider-base-url" className="form-input" value={baseUrl} onChange={(event) => setBaseUrl(event.target.value)} spellCheck={false} placeholder="https://relayrouter.io/v1" /><span className="form-hint">Default: https://relayrouter.io/v1</span>
          <label htmlFor="provider-api-key">API key</label><div className="secret-input-wrap"><input id="provider-api-key" className="form-input" type={showApiKey ? 'text' : 'password'} value={apiKeyInput} onChange={(event) => setApiKeyInput(event.target.value)} autoComplete="new-password" placeholder={apiConfigured ? 'A key is already saved. Enter a new key to replace it.' : 'Paste your RelayRouter API key'} /><button className="icon-button small" onClick={() => setShowApiKey(!showApiKey)} aria-label={showApiKey ? 'Hide API key' : 'Show API key'}>{showApiKey ? <EyeOff size={15} /> : <Eye size={15} />}</button></div>
          <div className="provider-actions"><button className="button button-primary" onClick={() => void saveProviderKey()} disabled={providerBusy || !apiKeyInput.trim()}><LockKeyhole size={14} /> Save API key</button><button className="button button-quiet" onClick={() => void testProvider()} disabled={providerBusy || !apiConfigured}><Activity size={14} /> Test connection</button>{apiConfigured && <button className="button button-danger" onClick={() => void removeProviderKey()} disabled={providerBusy}><Trash2 size={14} /> Remove key</button>}</div>
          <div className="credential-note"><ShieldCheck size={14} /><span>The key is stored in Windows Credential Manager. It is not written to SQLite or logs. Provider requests send it to the Base URL above, so use only a gateway you trust.</span></div>
          {providerFeedback && <div className="provider-feedback">{providerBusy && <RefreshCw size={13} className="spin" />}{providerFeedback}</div>}
          <a className="provider-doc-link" href="https://relayrouter.io/dashboard" target="_blank" rel="noreferrer">Open RelayRouter dashboard to create an API key <ArrowRight size={13} /></a>
        </div>
      </section>
      <section className="panel settings-panel"><div className="settings-panel-title"><div className="settings-panel-icon"><Sun size={17} /></div><div><h3>Appearance</h3><span>Personalize how RelayDesk looks.</span></div></div>
        <div className="setting-row"><div><strong>Theme</strong><span>Choose the application color scheme.</span></div><select value={settings.theme} onChange={(event) => void onSave({ theme: event.target.value as AppSettings['theme'] })}><option value="dark">Dark</option><option value="light">Light</option><option value="system">System</option></select></div>
        <div className="setting-row"><div><strong>Accent color</strong><span>Used for highlights and active controls.</span></div><div className="color-setting"><input aria-label="Accent color" type="color" value={settings.accentColor} onChange={(event) => void onSave({ accentColor: event.target.value })} /><code>{settings.accentColor.toUpperCase()}</code></div></div>
        <div className="setting-row"><div><strong>Reduce motion</strong><span>Limit non-essential interface animation.</span></div><button className={`toggle ${settings.reduceMotion ? 'on' : ''}`} role="switch" aria-checked={settings.reduceMotion} onClick={() => void onSave({ reduceMotion: !settings.reduceMotion })}><span /></button></div>
      </section>
      <section className="panel settings-panel"><div className="settings-panel-title"><div className="settings-panel-icon"><Database size={17} /></div><div><h3>Local data</h3><span>Application data is stored on this device.</span></div></div>
        <div className="path-row"><span>Data directory</span><code>{systemInfo?.dataDirectory ?? 'Waiting for runtime…'}</code></div><div className="path-row"><span>SQLite database</span><code>{systemInfo?.databasePath ?? 'Waiting for runtime…'}</code></div><div className="path-row"><span>Runtime</span><code>{systemInfo ? `${systemInfo.nodeVersion} · ${systemInfo.platform}/${systemInfo.architecture}` : 'Not connected'}</code></div>
      </section>
    </div><div className="settings-side"><section className="panel diagnostics-card"><div className="section-kicker">DIAGNOSTICS</div><h3>Runtime health</h3><p>Check that the desktop shell can communicate with the local Node runtime and database.</p><button className="button button-primary full-width" onClick={onRefresh} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''} /> Run health check</button><div className="diagnostics-foot"><ShieldCheck size={14} /> Provider secrets are held by the OS credential store.</div></section><section className="panel version-card"><div className="section-kicker">APPLICATION</div><div className="version-line"><span>RelayDesk</span><strong>v0.7.0</strong></div><div className="version-line"><span>Milestone</span><strong>6 / 8</strong></div><div className="version-line"><span>Storage</span><strong>SQLite</strong></div><div className="version-line"><span>Desktop shell</span><strong>Tauri 2</strong></div></section></div></div>
  </div>;
}
