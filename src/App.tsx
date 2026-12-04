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
  Sparkles,
  X,
} from 'lucide-react';
import { ByokModal } from './components/ByokModal';
import { IconTemplateModal } from './components/IconTemplateModal';
import { NoteComposer } from './components/NoteComposer';
import { SortableNoteCard } from './components/SortableNoteCard';
import { SyncModal } from './components/SyncModal';
import { ToastContainer, type ToastNotice } from './components/ToastContainer';
import { TodoToolbar } from './components/TodoToolbar';
import { TopBar } from './components/TopBar';
import { VoiceGlossaryModal } from './components/VoiceGlossaryModal';
import { useByokConfig } from './hooks/useByokConfig';
import { useDraftComposer } from './hooks/useDraftComposer';
import { isSeedTodo, useTodoStore } from './hooks/useTodoStore';
import type {
  FilterType,
  GlossaryEntry,
  Todo,
} from './types';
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
      <TopBar
        activeGlossaryCount={glossary.filter((e) => e.enabled).length}
        byokConfig={byok.config}
        byokLocked={byok.isLocked}
        user={user}
        authLoading={authLoading}
        syncStatus={syncStatus}
        onOpenGlossary={() => setGlossaryModalOpen(true)}
        onOpenByok={() => setByokModalOpen(true)}
        onOpenSync={() => setSyncModalOpen(true)}
      />

      <NoteComposer
        composer={composer}
        byokEnabled={byok.config.enabled}
        byokLocked={byok.isLocked}
        onOpenTemplateModal={() => setTemplateModalOpen(true)}
        onOpenByok={() => setByokModalOpen(true)}
        onSwitchVoiceEngine={(engine) => {
          void byok.saveConfig({ ...byok.config, voiceEngine: engine });
        }}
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

      <TodoToolbar
        filter={filter}
        onFilterChange={setFilter}
        totalCount={todos.length}
        activeCount={activeCount}
        searchQuery={searchQuery}
        onSearchChange={setSearchQuery}
      />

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
