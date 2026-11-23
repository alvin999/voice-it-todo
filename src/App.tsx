import { useEffect, useMemo, useRef, useState } from 'react';
import {
  DndContext,
  closestCenter,
  KeyboardSensor,
  MouseSensor,
  TouchSensor,
  useSensor,
  useSensors,
} from '@dnd-kit/core';
import type { DragEndEvent } from '@dnd-kit/core';
import {
  arrayMove,
  SortableContext,
  sortableKeyboardCoordinates,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import {
  BookText,
  Cloud,
  HardDrive,
  KeyRound,
  Lock,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { ByokModal } from './components/ByokModal';
import { IconTemplateModal } from './components/IconTemplateModal';
import { NoteComposer } from './components/NoteComposer';
import { SortableNoteCard } from './components/SortableNoteCard';
import { SyncModal } from './components/SyncModal';
import { ToastContainer, type ToastNotice } from './components/ToastContainer';
import { VoiceGlossaryModal } from './components/VoiceGlossaryModal';
import { useByokConfig } from './hooks/useByokConfig';
import { useDraftComposer } from './hooks/useDraftComposer';
import { isSeedTodo, useTodoStore } from './hooks/useTodoStore';
import type {
  FilterType,
  GlossaryEntry,
  Todo,
} from './types';
import { PROVIDER_PRESETS } from './utils/byokAi';
import {
  loadGlossary,
  saveGlossary,
  upsertGlossaryEntry,
} from './utils/voiceGlossary';
import './App.css';

export function App() {
  const {
    todos,
    aiPendingIds,
    user,
    authLoading,
    syncStatus,
    loginWithGoogle,
    logout,
    fetchFromCloud,
    pushAllToCloud,
    addTodo,
    updateTodo,
    toggleTodo,
    deleteTodo,
    restoreTodo,
    reorderTodos,
    loadSeedTodos,
    clearSeedTodos,
  } = useTodoStore();

  const [filter, setFilter] = useState<FilterType>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [syncModalOpen, setSyncModalOpen] = useState(false);
  const [byokModalOpen, setByokModalOpen] = useState(false);
  const [templateModalOpen, setTemplateModalOpen] = useState(false);
  const [, setTemplateUpdateTick] = useState(0);
  const [aiNotice, setAiNotice] = useState<string | null>(null);
  const [recentlyDeleted, setRecentlyDeleted] = useState<Todo | null>(null);
  const undoTimeoutRef = useRef<number | null>(null);

  const [glossary, setGlossary] = useState<GlossaryEntry[]>(loadGlossary);
  const [glossaryModalOpen, setGlossaryModalOpen] = useState(false);
  const [toastNotice, setToastNotice] = useState<ToastNotice | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const byok = useByokConfig();

  const showToast = (message: string, variant: 'error' | 'info' = 'info') => {
    setToastNotice({ message, variant });
    if (toastTimerRef.current) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setToastNotice(null);
    }, 5000);
  };

  const updateGlossary = (next: GlossaryEntry[]) => {
    setGlossary(next);
    saveGlossary(next);
  };

  const handleLearnGlossary = (wrong: string, correct: string) => {
    const next = upsertGlossaryEntry(glossary, wrong, correct);
    updateGlossary(next);
  };

  const composer = useDraftComposer({
    byokConfig: byok.config,
    byokLocked: byok.isLocked,
    glossary,
    addTodo,
    showToast,
    onClearAiNotice: () => setAiNotice(null),
  });

  const sensors = useSensors(
    useSensor(MouseSensor, { activationConstraint: { distance: 6 } }),
    useSensor(TouchSensor, { activationConstraint: { delay: 180, tolerance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );

  const filteredTodos = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return todos.filter((item) => {
      if (filter === 'active' && item.completed) return false;
      if (filter === 'completed' && !item.completed) return false;
      if (!q) return true;
      return (
        item.title.toLowerCase().includes(q) ||
        item.contextNote.toLowerCase().includes(q) ||
        item.transcript.toLowerCase().includes(q) ||
        item.tags.some((t) => t.toLowerCase().includes(q))
      );
    });
  }, [todos, filter, searchQuery]);

  const activeCount = useMemo(
    () => todos.filter((t) => !t.completed).length,
    [todos]
  );

  const hasSeedTodos = useMemo(() => todos.some(isSeedTodo), [todos]);

  const handleDelete = (id: string) => {
    const target = todos.find((t) => t.id === id);
    if (target) {
      setRecentlyDeleted(target);
      if (undoTimeoutRef.current) {
        window.clearTimeout(undoTimeoutRef.current);
      }
      undoTimeoutRef.current = window.setTimeout(() => {
        setRecentlyDeleted(null);
      }, 5000);
    }
    deleteTodo(id);
  };

  const handleUndoDelete = () => {
    if (recentlyDeleted) {
      void restoreTodo(recentlyDeleted);
      setRecentlyDeleted(null);
      if (undoTimeoutRef.current) {
        window.clearTimeout(undoTimeoutRef.current);
      }
    }
  };

  const isReorderEnabled = filter === 'all' && !searchQuery.trim();

  const handleDragEnd = (event: DragEndEvent) => {
    if (!isReorderEnabled) return;
    const { active, over } = event;
    if (!over || active.id === over.id) return;

    const oldIndex = todos.findIndex((t) => t.id === active.id);
    const newIndex = todos.findIndex((t) => t.id === over.id);
    if (oldIndex === -1 || newIndex === -1) return;

    const reordered = arrayMove(todos, oldIndex, newIndex);
    void reorderTodos(reordered);
  };

  const handleExportJson = () => {
    const blob = new Blob([JSON.stringify(todos, null, 2)], {
      type: 'application/json',
    });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `voiceittodo-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  useEffect(() => {
    if (!syncModalOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        setSyncModalOpen(false);
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [syncModalOpen]);

  return (
    <div className="app-shell">
      <header className="top-bar">
        <div className="brand">
          <div className="brand-mark">
            <img src="/favicon.svg" alt="大方無虞 VoiceItTodo" className="brand-logo-img" />
          </div>
          <div>
            <h1 className="brand-title">大方無虞 VoiceItTodo</h1>
            <p className="brand-subtitle">大方吾語，大方無虞</p>
          </div>
        </div>

        <div className="top-actions">
          <button
            type="button"
            className="sync-pill"
            onClick={() => setGlossaryModalOpen(true)}
            title="管理語音錯字自動替換詞庫"
          >
            <BookText size={14} />
            <span>
              語音詞庫
              {glossary.filter((e) => e.enabled).length > 0
                ? ` (${glossary.filter((e) => e.enabled).length})`
                : ''}
            </span>
          </button>

          <button
            type="button"
            className={`sync-pill ${byok.config.enabled && !byok.isLocked ? 'is-cloud' : ''}`}
            onClick={() => setByokModalOpen(true)}
            title="設定 AI 金鑰 (Ollama / Groq / Gemini / OpenAI / Claude)"
          >
            {byok.isLocked ? <Lock size={14} /> : <KeyRound size={14} />}
            <span>
              {byok.isLocked
                ? 'AI 已鎖定'
                : byok.config.enabled
                  ? `AI: ${PROVIDER_PRESETS[byok.config.provider].label}`
                  : 'AI 金鑰'}
            </span>
          </button>

          <button
            type="button"
            className={`sync-pill ${syncStatus.mode === 'cloud' ? 'is-cloud' : ''} ${syncStatus.error ? 'has-error' : ''
              }`}
            onClick={() => setSyncModalOpen(true)}
          >
            {syncStatus.mode === 'cloud' ? <Cloud size={15} /> : <HardDrive size={15} />}
            <span>
              {authLoading
                ? '檢查登入...'
                : syncStatus.syncing
                  ? '同步中...'
                  : user
                    ? `${user.name} · 雲端同步`
                    : '本機儲存 · 登入同步'}
            </span>
          </button>
        </div>
      </header>

      <NoteComposer
        composer={composer}
        byokEnabled={byok.config.enabled}
        byokLocked={byok.isLocked}
        onOpenTemplateModal={() => setTemplateModalOpen(true)}
        onLearnGlossary={handleLearnGlossary}
      />

      {aiNotice && (
        <div className="notice-banner">
          <span>{aiNotice}</span>
          <button
            type="button"
            className="icon-btn"
            style={{ width: 22, height: 22 }}
            onClick={() => setAiNotice(null)}
            aria-label="關閉提示"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {syncStatus.error && <div className="error-toast">{syncStatus.error}</div>}

      <div className="toolbar">
        <div className="filter-tabs" role="tablist">
          <button
            type="button"
            className={`filter-tab ${filter === 'all' ? 'is-active' : ''}`}
            onClick={() => setFilter('all')}
          >
            全部 ({todos.length})
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'active' ? 'is-active' : ''}`}
            onClick={() => setFilter('active')}
          >
            進行中 ({activeCount})
          </button>
          <button
            type="button"
            className={`filter-tab ${filter === 'completed' ? 'is-active' : ''}`}
            onClick={() => setFilter('completed')}
          >
            已完成 ({todos.length - activeCount})
          </button>
        </div>

        <div className="search-box">
          <Search size={15} color="#8b9098" />
          <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder="搜尋標題、脈絡或逐字稿..."
          />
          {searchQuery && (
            <button
              type="button"
              className="icon-btn"
              style={{ width: 22, height: 22 }}
              onClick={() => setSearchQuery('')}
              aria-label="清除搜尋"
            >
              <X size={13} />
            </button>
          )}
        </div>
      </div>

      {hasSeedTodos && (
        <div className="seed-banner" role="status">
          <div className="seed-banner-text">
            <Sparkles size={14} />
            <span>目前包含功能教學範例，點擊展開、更換圖示或拖曳排序體驗。</span>
          </div>
          <button
            type="button"
            className="seed-banner-clear"
            onClick={clearSeedTodos}
          >
            清除教學範例
          </button>
        </div>
      )}

      {filteredTodos.length === 0 ? (
        <div className="empty-state">
          <strong>
            {todos.length === 0 ? '目前還沒有待辦便利貼' : '目前沒有符合條件的便利貼'}
          </strong>
          <p>按一下輸入框右側麥克風直接口述，系統會自動幫你保留完整脈絡。</p>
          {todos.length === 0 && (
            <button
              type="button"
              className="empty-seed-btn"
              onClick={loadSeedTodos}
            >
              <Sparkles size={14} />
              載入教學範例
            </button>
          )}
        </div>
      ) : (
        <DndContext
          sensors={sensors}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          <SortableContext
            items={filteredTodos.map((t) => t.id)}
            strategy={verticalListSortingStrategy}
          >
            <div className="todo-list">
              {filteredTodos.map((todo) => (
                <SortableNoteCard
                  key={todo.id}
                  todo={todo}
                  canReorder={isReorderEnabled}
                  isAiPending={aiPendingIds.includes(todo.id)}
                  glossary={glossary}
                  byokConfig={byok.config}
                  byokLocked={byok.isLocked}
                  onToggle={toggleTodo}
                  onDelete={handleDelete}
                  onUpdate={updateTodo}
                />
              ))}
            </div>
          </SortableContext>
        </DndContext>
      )}

      <SyncModal
        open={syncModalOpen}
        user={user}
        syncStatus={syncStatus}
        onClose={() => setSyncModalOpen(false)}
        onLogin={loginWithGoogle}
        onLogout={logout}
        onExportJson={handleExportJson}
        onFetchFromCloud={fetchFromCloud}
        onPushAllToCloud={pushAllToCloud}
      />

      <ByokModal
        open={byokModalOpen}
        config={byok.config}
        isLocked={byok.isLocked}
        cryptoError={byok.cryptoError}
        onClose={() => setByokModalOpen(false)}
        onSave={byok.saveConfig}
        onUnlock={byok.unlockWithPassword}
        onLock={byok.lockSession}
        onClearKey={byok.clearApiKey}
      />

      <IconTemplateModal
        open={templateModalOpen}
        onClose={() => setTemplateModalOpen(false)}
        onTemplatesUpdated={() => {
          setTemplateUpdateTick((t) => t + 1);
          composer.syncTemplateAfterModalUpdate();
        }}
      />

      <VoiceGlossaryModal
        open={glossaryModalOpen}
        entries={glossary}
        onChange={updateGlossary}
        onClose={() => setGlossaryModalOpen(false)}
      />

      <ToastContainer
        toastNotice={toastNotice}
        onDismissToast={() => setToastNotice(null)}
        recentlyDeleted={recentlyDeleted}
        onUndoDelete={handleUndoDelete}
        onDismissUndo={() => setRecentlyDeleted(null)}
      />
    </div>
  );
}

export default App;
