import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Channel, invoke } from '@tauri-apps/api/core';
import {
  Activity, ArrowDownRight, ArrowRight, Bot, Check, ChevronDown,
  CircleHelp, Command, Cpu, Database, Eye, EyeOff, FileCode2, FolderKanban,
  KeyRound, LayoutDashboard, LockKeyhole, Menu, MessageSquareText, Monitor,
  MoreHorizontal, Network, Package, Plug, Plus, RefreshCw, Send, Settings2,
  ShieldCheck, Sparkles, Sun, Trash2, Workflow, X,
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
};
type StoredMessage = { id: string; conversationId: string; role: 'system' | 'user' | 'assistant'; content: string; modelId: string; createdAt: string };
type Conversation = { id: string; title: string; modelId: string; createdAt: string; updatedAt: string };
type ProviderModel = { id: string; ownedBy: string | null; created: number | null };
type ChatStreamEvent = { event: 'delta' | 'done' | 'error'; text?: string; model?: string; usage?: unknown; error?: string };
type ProviderMessage = { role: 'system' | 'user' | 'assistant'; content: string };
type RuntimeEvent = { id: number; type: string; summary: string; createdAt: string };

const DEFAULT_SETTINGS: AppSettings = {
  theme: 'dark', accentColor: '#a78bfa', reduceMotion: false,
  providerBaseUrl: 'https://relayrouter.io/v1', defaultModel: '',
};

const navItems: Array<{ id: NavId; label: string; icon: typeof LayoutDashboard; group: string }> = [
  { id: 'chat', label: 'AI Chat', icon: MessageSquareText, group: 'WORKSPACE' },
  { id: 'overview', label: 'Overview', icon: LayoutDashboard, group: 'WORKSPACE' },
  { id: 'workspace', label: 'Projects', icon: FolderKanban, group: 'WORKSPACE' },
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
        return <ChatPage settings={settings} apiConfigured={providerConfigured} onOpenSettings={() => setActivePage('settings')} onSaveDefaultModel={saveDefaultModel} onToast={setToast} />;
      case 'settings':
        return <SettingsPage settings={settings} systemInfo={systemInfo} apiConfigured={providerConfigured} onSave={saveSetting} onRefresh={refreshRuntime} onSaveApiKey={saveApiKey} onDeleteApiKey={deleteApiKey} busy={busy} />;
      case 'workspace':
        return <ComingSoonPage icon={FolderKanban} title="Project workspace" eyebrow="PHASE 6" description="A focused place for your project files, code previews, terminal sessions, diffs, and project-specific context." features={['Project explorer and multi-root folders', 'Monaco editor with diff review', 'Managed terminal and local process activity']} />;
      case 'agents':
        return <ComingSoonPage icon={Bot} title="Agent runtime" eyebrow="PHASE 2" description="The execution layer will turn a conversation into bounded, observable work. Single Agent is the default; multi-agent coordination comes later." features={['Ask, Plan, Code, Agent, and Debug modes', 'Tool-call timeline, stop and retry', 'Context manager and execution checkpoints']} />;
      case 'mcp':
        return <ComingSoonPage icon={Network} title="MCP servers" eyebrow="PHASE 3" description="Connect local tools through managed MCP processes. Each server will have explicit capabilities, permissions, connection status, and logs." features={['Local stdio server lifecycle', 'Tool discovery and per-tool permissions', 'Claude Desktop configuration import']} />;
      case 'skills':
        return <ComingSoonPage icon={Sparkles} title="Skills library" eyebrow="PHASE 4" description="Install reusable workflows from folders, ZIP files, and Git repositories. Skills are loaded only when relevant to the task." features={['SKILL.md metadata discovery', 'Enable, disable, update, and inspect', 'Dependency and permission checks']} />;
      case 'extensions':
        return <ComingSoonPage icon={Package} title="Extension hub" eyebrow="PHASE 5" description="A plugin package can bundle skills, MCP configuration, scripts, assets, and optional UI contributions under one inspectable manifest." features={['Local folder, ZIP, and Git sources', 'Dependency and compatibility checks', 'Permission review and rollback']} />;
      default:
        return <OverviewPage health={health} systemInfo={systemInfo} events={events} lastChecked={lastChecked} onRefresh={refreshRuntime} busy={busy} />;
    }
  }, [activePage, settings, systemInfo, saveSetting, saveDefaultModel, saveApiKey, deleteApiKey, providerConfigured, refreshRuntime, busy, health, events, lastChecked]);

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
                    {item.id === 'agents' && <span className="nav-beta">SOON</span>}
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
            <button className="help-button" onClick={() => setToast('Phase 0 foundation build · See docs/PHASE-0-REPORT.md')}><CircleHelp size={16} /><span>Help</span></button>
          </div>
        </header>

        <div className="page-wrap">
          <div className="page-content">{pageContent}</div>
          <footer className="app-footer"><span>RELAYDESK <b>·</b> v0.2.0 AI CHAT CORE</span><span><LockKeyhole size={12} /> LOCAL-FIRST BY DEFAULT</span></footer>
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
          <div className="panel-heading"><div><div className="section-kicker">BUILD PLAN</div><h3>What comes next</h3></div><span className="mini-chip">PHASE 1 / 8</span></div>
          <div className="roadmap-list">
            <RoadmapRow icon={Monitor} title="Desktop foundation" detail="App shell, local runtime, SQLite, settings, logs" status="complete" />
            <RoadmapRow icon={MessageSquareText} title="AI chat core" detail="RelayRouter, model discovery, streaming conversations" status="complete" />
            <RoadmapRow icon={Bot} title="Single Agent" detail="Modes, bounded tool loop, stop and retry" status="queued" />
            <RoadmapRow icon={Plug} title="MCP + Skills" detail="Local tools, skill discovery, controlled execution" status="queued" />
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

function ComingSoonPage({ icon: Icon, title, eyebrow, description, features }: { icon: typeof Cpu; title: string; eyebrow: string; description: string; features: string[] }) {
  return <div className="module-page"><div className="module-hero-icon"><Icon size={24} /></div><div className="eyebrow">PLATFORM MODULE <span className="eyebrow-line" /></div><h1>{title}</h1><p className="page-lede">{description}</p><div className="module-status-row"><span className="mini-chip">{eyebrow}</span><span className="queued-label"><span /> NOT IMPLEMENTED YET</span></div><section className="panel module-scope"><div className="section-kicker">PLANNED CAPABILITIES</div><h3>Included in this module</h3>{features.map((feature) => <div className="scope-row" key={feature}><div className="scope-check"><Check size={13} /></div><span>{feature}</span></div>)}</section><div className="module-footnote"><LockKeyhole size={14} /> This navigation item is a roadmap placeholder. It does not imply that the module is already functional.</div></div>;
}

function ChatPage({ settings, apiConfigured, onOpenSettings, onSaveDefaultModel, onToast }: {
  settings: AppSettings;
  apiConfigured: boolean;
  onOpenSettings: () => void;
  onSaveDefaultModel: (model: string) => Promise<void>;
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
  const scrollRef = useRef<HTMLDivElement>(null);

  const loadMessages = useCallback(async (conversationId: string) => {
    const rows = await runtimeRequest<StoredMessage[]>('conversation.messages', { conversationId });
    setMessages(rows);
  }, []);

  const loadConversations = useCallback(async () => {
    let rows = await runtimeRequest<Conversation[]>('conversations.list');
    if (rows.length === 0) {
      const created = await runtimeRequest<Conversation>('conversation.create', { modelId: settings.defaultModel });
      rows = [created];
    }
    setConversations(rows);
    const selected = rows.find((row) => row.id === activeConversationId) ?? rows[0];
    setActiveConversationId(selected.id);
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
      } else if (settings.defaultModel) {
        setModel(settings.defaultModel);
      }
      setChatError('');
    } catch (error) {
      setChatError(error instanceof Error ? error.message : String(error));
    } finally {
      setLoadingModels(false);
    }
  }, [apiConfigured, settings.providerBaseUrl, settings.defaultModel, onSaveDefaultModel]);

  useEffect(() => {
    let active = true;
    const boot = async () => {
      try {
        await loadConversations();
      } catch (error) {
        if (active) setChatError(error instanceof Error ? error.message : String(error));
      } finally { if (active) setLoading(false); }
      if (active) await loadModels();
    };
    void boot();
    return () => { active = false; };
  }, [loadConversations, loadModels]);

  useEffect(() => {
    if (scrollRef.current) scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
  }, [messages]);

  const filteredModels = useMemo(() => models.filter((item) => item.id.toLowerCase().includes(modelSearch.toLowerCase())), [models, modelSearch]);

  const createConversation = async () => {
    try {
      const created = await runtimeRequest<Conversation>('conversation.create', { modelId: model || settings.defaultModel });
      setConversations((current) => [created, ...current]);
      setActiveConversationId(created.id);
      setMessages([]);
      setChatError('');
    } catch (error) { onToast(error instanceof Error ? error.message : String(error)); }
  };

  const selectConversation = async (id: string) => {
    setActiveConversationId(id);
    setChatError('');
    try { await loadMessages(id); }
    catch (error) { setChatError(error instanceof Error ? error.message : String(error)); }
  };

  const sendMessage = async () => {
    const content = prompt.trim();
    if (!content || sending) return;
    if (!apiConfigured) { setChatError('Add your RelayRouter API key in Settings before sending a message.'); return; }
    if (!model) { setChatError('No model is selected. Refresh the model list in Settings or choose a model.'); return; }
    const conversationId = activeConversationId;
    if (!conversationId) { setChatError('No active conversation. Create a new conversation and try again.'); return; }
    setPrompt('');
    setChatError('');
    setSending(true);
    try {
      const userMessage = await runtimeRequest<StoredMessage>('message.append', { conversationId, role: 'user', content, modelId: model });
      const apiMessages: ProviderMessage[] = [...messages, userMessage].filter((item) => item.role !== 'system').slice(-80).map((item) => ({ role: item.role as ProviderMessage['role'], content: item.content }));
      setMessages((current) => [...current, userMessage, { id: 'streaming-assistant', conversationId, role: 'assistant', content: '', modelId: model, createdAt: new Date().toISOString() }]);
      const channel = new Channel<ChatStreamEvent>();
      let answer = '';
      channel.onmessage = (event) => {
        if (event.event === 'delta' && event.text) {
          answer += event.text;
          setMessages((current) => current.map((item) => item.id === 'streaming-assistant' ? { ...item, content: answer } : item));
        }
        if (event.event === 'error' && event.error) setChatError(event.error);
      };
      await invoke('runtime_stream_request', {
        method: 'provider.chat.stream',
        params: { baseUrl: settings.providerBaseUrl, model, messages: apiMessages },
        onEvent: channel,
      });
      if (!answer.trim()) throw new Error('The provider completed the request without returning text.');
      const saved = await runtimeRequest<StoredMessage>('message.append', { conversationId, role: 'assistant', content: answer, modelId: model });
      setMessages((current) => current.map((item) => item.id === 'streaming-assistant' ? saved : item));
      setConversations((current) => current.map((item) => item.id === conversationId ? { ...item, title: item.title === 'New conversation' ? content.slice(0, 58) : item.title, updatedAt: new Date().toISOString() } : item).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt)));
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      setChatError(message);
      setMessages((current) => current.filter((item) => item.id !== 'streaming-assistant'));
    } finally { setSending(false); }
  };

  return <div className="chat-page">
    <div className="eyebrow">PHASE 1 · AI CHAT CORE <span className="eyebrow-line" /></div>
    <div className="chat-heading"><div><h1>AI Chat</h1><p className="page-lede">A persistent conversation with models available to your RelayRouter key.</p></div><button className="button button-quiet" onClick={() => void createConversation()}><Plus size={14} /> New chat</button></div>
    {!apiConfigured && <div className="chat-setup-banner"><div className="setup-banner-icon"><KeyRound size={19} /></div><div><strong>Connect RelayRouter to start chatting</strong><span>Your API key is saved in the Windows Credential Manager, not in the app database.</span></div><button className="button button-primary" onClick={onOpenSettings}>Configure provider <ArrowRight size={14} /></button></div>}
    <div className="chat-workspace">
      <aside className="conversation-rail">
        <div className="conversation-rail-title"><span>HISTORY</span><span>{conversations.length}</span></div>
        {conversations.map((conversation) => <button key={conversation.id} className={`conversation-item ${activeConversationId === conversation.id ? 'active' : ''}`} onClick={() => void selectConversation(conversation.id)}><MessageSquareText size={14} /><span>{conversation.title}</span></button>)}
      </aside>
      <section className="chat-panel">
        <div className="chat-toolbar">
          <div className="chat-toolbar-label"><span className="status-dot" />{apiConfigured ? 'API KEY CONFIGURED' : 'PROVIDER NOT CONFIGURED'}</div>
          <div className="model-picker-wrap">
            <input className="model-search" value={modelSearch} onChange={(event) => setModelSearch(event.target.value)} placeholder="Filter models…" aria-label="Filter models" />
            <select aria-label="Select model" value={model} onChange={(event) => { setModel(event.target.value); void onSaveDefaultModel(event.target.value); }} disabled={!apiConfigured || models.length === 0}>
              {!model && <option value="">Select model</option>}
              {model && !filteredModels.some((item) => item.id === model) && <option value={model}>{model}</option>}
              {filteredModels.map((item) => <option key={item.id} value={item.id}>{item.id}</option>)}
            </select>
            <button className="icon-button small" onClick={() => void loadModels()} disabled={!apiConfigured || loadingModels} title="Refresh models"><RefreshCw size={14} className={loadingModels ? 'spin' : ''} /></button>
          </div>
        </div>
        <div className="chat-messages" ref={scrollRef}>
          {loading ? <div className="chat-empty"><RefreshCw className="spin" size={21} /><strong>Loading conversations…</strong></div> : messages.length === 0 ? <div className="chat-empty"><div className="chat-empty-mark"><Sparkles size={23} /></div><strong>What are we building today?</strong><span>Choose a model, type a message, and the response will stream into this conversation.</span>{!apiConfigured && <button className="text-action" onClick={onOpenSettings}>Set up your API key <ArrowRight size={13} /></button>}</div> : messages.map((item) => <div className={`message-row ${item.role}`} key={item.id}><div className="message-avatar">{item.role === 'assistant' ? <Sparkles size={15} /> : 'U'}</div><div className="message-content"><div className="message-meta"><strong>{item.role === 'assistant' ? 'RelayDesk' : 'You'}</strong><span>{item.modelId || (item.role === 'user' ? 'USER' : '')}</span></div><div className="message-text">{item.content || (item.id === 'streaming-assistant' ? <span className="stream-cursor" /> : '')}</div></div></div>)}
        </div>
        {chatError && <div className="chat-error"><span>{chatError}</span><button onClick={() => setChatError('')} aria-label="Dismiss error"><X size={14} /></button></div>}
        <div className="chat-composer"><textarea value={prompt} onChange={(event) => setPrompt(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void sendMessage(); } }} placeholder={apiConfigured ? 'Message RelayDesk… (Enter to send, Shift + Enter for newline)' : 'Configure a RelayRouter API key to start chatting…'} disabled={!apiConfigured || sending} rows={2} /><div className="composer-footer"><span><LockKeyhole size={12} /> Sent to {settings.providerBaseUrl}</span><button className="button button-primary" onClick={() => void sendMessage()} disabled={!prompt.trim() || sending || !apiConfigured}><Send size={14} /> {sending ? 'Generating…' : 'Send'}</button></div></div>
      </section>
    </div>
  </div>;
}

type ProviderTestResult = { ok: boolean; modelCount: number; sampleModels: string[] };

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
    </div><div className="settings-side"><section className="panel diagnostics-card"><div className="section-kicker">DIAGNOSTICS</div><h3>Runtime health</h3><p>Check that the desktop shell can communicate with the local Node runtime and database.</p><button className="button button-primary full-width" onClick={onRefresh} disabled={busy}><RefreshCw size={14} className={busy ? 'spin' : ''} /> Run health check</button><div className="diagnostics-foot"><ShieldCheck size={14} /> Provider secrets are held by the OS credential store.</div></section><section className="panel version-card"><div className="section-kicker">APPLICATION</div><div className="version-line"><span>RelayDesk</span><strong>v0.2.0</strong></div><div className="version-line"><span>Milestone</span><strong>1 / 8</strong></div><div className="version-line"><span>Storage</span><strong>SQLite</strong></div><div className="version-line"><span>Desktop shell</span><strong>Tauri 2</strong></div></section></div></div>
  </div>;
}
