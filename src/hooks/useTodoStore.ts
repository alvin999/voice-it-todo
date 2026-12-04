import { useCallback, useEffect, useRef, useState } from 'react';
import type {
  AuthUser,
  ByokConfig,
  InputParseMode,
  NoteIconId,
  ParsedNoteInput,
  SyncStatus,
  Todo,
} from '../types';
import { parseNoteWithByok } from '../utils/byokAi';
import { parseVoiceOrTextNote } from '../utils/contextParser';

const STORAGE_TODOS_KEY = 'postittodo_items_v2';

const SEED_TODO_ID_PREFIX = 'demo-guide-';

export function isSeedTodo(todo: Pick<Todo, 'id'>): boolean {
  return todo.id.startsWith(SEED_TODO_ID_PREFIX);
}

function getSeedTodos(): Todo[] {
  const now = new Date().toISOString();
  const suffix = () => crypto.randomUUID().slice(0, 8);
  return [
    {
      id: `${SEED_TODO_ID_PREFIX}1-${suffix()}`,
      title: '點這張卡片展開，看看語音逐字稿怎麼被整理',
      contextNote:
        '隨口說出完整來龍去脈，系統會自動提煉精簡標題與脈絡備註，主畫面保持清爽，需要時再展開查看原始逐字稿。',
      transcript:
        '那個…幫我記一下，等一下要試試看點擊卡片展開的功能，聽說講話太長的時候，原本的逐字稿也會一起留著不會不見對吧？',
      tags: ['① 語音拆解', '點擊展開'],
      icon: 'lightbulb',
      completed: false,
      order: 0,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `${SEED_TODO_ID_PREFIX}2-${suffix()}`,
      title: '點左側圖示更換分類，或按住手把上下拖曳排序',
      contextNote:
        '點擊標題旁的圖示可切換 13 種情境圖示；在「全部」且無搜尋關鍵字時，按住最左側手把即可拖曳調整順序，右側也能編輯或刪除。',
      transcript: '',
      tags: ['② 圖示與排序', '動手試試'],
      icon: 'wrench',
      completed: false,
      order: 1,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `${SEED_TODO_ID_PREFIX}3-${suffix()}`,
      title: '設定自備 AI 金鑰，解鎖「智慧解析」自動分類',
      contextNote:
        '未設定金鑰時採用本機規則「一般整理」；點擊上方金鑰設定（支援 Gemini、OpenAI、Claude、Groq 或本機 Ollama），即可自動拆解重點並配對圖示與標籤。',
      transcript: '',
      tags: ['③ 智慧解析', 'BYOK'],
      icon: 'briefcase',
      completed: false,
      order: 2,
      createdAt: now,
      updatedAt: now,
    },
    {
      id: `${SEED_TODO_ID_PREFIX}4-${suffix()}`,
      title: '資料預設存在本機，免登入即可離線使用',
      contextNote:
        '所有待辦優先儲存在瀏覽器本機；若需跨裝置同步，可點擊上方設定登入 Google 帳號。（試著切換上方「全部／進行中／已完成」看看篩選效果）',
      transcript: '',
      tags: ['④ 本機優先', '雲端同步'],
      icon: 'calendar',
      completed: true,
      order: 3,
      createdAt: now,
      updatedAt: now,
    },
  ];
}

function loadLocalTodos(): Todo[] {
  if (typeof window === 'undefined') return [];
  try {
    const raw = localStorage.getItem(STORAGE_TODOS_KEY);
    if (!raw) {
      const seed = getSeedTodos();
      localStorage.setItem(STORAGE_TODOS_KEY, JSON.stringify(seed));
      return seed;
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function useTodoStore() {
  const [todos, setTodos] = useState<Todo[]>(loadLocalTodos);
  const [aiPendingIds, setAiPendingIds] = useState<string[]>([]);
  const [user, setUser] = useState<AuthUser | null>(null);
  const [authLoading, setAuthLoading] = useState<boolean>(true);
  const [syncStatus, setSyncStatus] = useState<SyncStatus>({
    mode: 'local',
    syncing: false,
    lastSyncedAt: null,
    error: null,
  });

  const todosRef = useRef(todos);
  todosRef.current = todos;
  const aiPendingIdsRef = useRef(aiPendingIds);
  aiPendingIdsRef.current = aiPendingIds;
  const userRef = useRef(user);
  userRef.current = user;
  // 記錄在 AI 背景整理期間已被使用者手動編輯的卡片 ID，避免背景結果覆寫使用者編輯
  const editedWhilePendingRef = useRef<Set<string>>(new Set());

  // 每次變動即寫入本機儲存 (Local-first)
  useEffect(() => {
    try {
      localStorage.setItem(STORAGE_TODOS_KEY, JSON.stringify(todos));
    } catch {
      // 忽略瀏覽器隱私模式儲存限制
    }
  }, [todos]);

  const fetchFromCloud = useCallback(async () => {
    if (!userRef.current) {
      setSyncStatus({
        mode: 'local',
        syncing: false,
        lastSyncedAt: null,
        error: null,
      });
      return;
    }

    setSyncStatus((prev) => ({ ...prev, mode: 'cloud', syncing: true, error: null }));
    try {
      const res = await fetch('/api/todos', { credentials: 'include' });
      if (res.status === 401) {
        setUser(null);
        setSyncStatus({ mode: 'local', syncing: false, lastSyncedAt: null, error: null });
        return;
      }
      if (!res.ok) throw new Error(`雲端同步失敗 (${res.status})`);
      const remoteTodos = (await res.json()) as Todo[];
      setTodos(remoteTodos);
      setSyncStatus({
        mode: 'cloud',
        syncing: false,
        lastSyncedAt: new Date().toISOString(),
        error: null,
      });
    } catch (err) {
      setSyncStatus((prev) => ({
        ...prev,
        mode: 'cloud',
        syncing: false,
        error: err instanceof Error ? err.message : '無法連線到雲端同步服務',
      }));
    }
  }, []);

  const pushAllToCloud = useCallback(async () => {
    if (!userRef.current) return;
    setSyncStatus((prev) => ({ ...prev, syncing: true, error: null }));
    try {
      const localNonSeed = todosRef.current.filter((t) => !isSeedTodo(t));
      const res = await fetch('/api/todos/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
        body: JSON.stringify({ todos: localNonSeed }),
      });
      if (!res.ok) throw new Error(`同步失敗 (${res.status})`);
      const synced = (await res.json()) as Todo[];
      setTodos(synced);
      setSyncStatus({
        mode: 'cloud',
        syncing: false,
        lastSyncedAt: new Date().toISOString(),
        error: null,
      });
    } catch (err) {
      setSyncStatus((prev) => ({
        ...prev,
        syncing: false,
        error: err instanceof Error ? err.message : '雲端同步失敗',
      }));
    }
  }, []);

  // 初始化時檢查登入狀態；若已登入，將本機非範例待辦合併同步至雲端
  useEffect(() => {
    let cancelled = false;
    async function initAuth() {
      try {
        const res = await fetch('/api/auth/me', { credentials: 'include' });
        if (!res.ok) {
          if (!cancelled) setAuthLoading(false);
          return;
        }
        const data = (await res.json()) as { user: AuthUser | null };
        if (cancelled) return;

        if (!data.user) {
          setUser(null);
          setSyncStatus({ mode: 'local', syncing: false, lastSyncedAt: null, error: null });
          setAuthLoading(false);
          return;
        }

        setUser(data.user);
        userRef.current = data.user;
        setSyncStatus((prev) => ({ ...prev, mode: 'cloud', syncing: true, error: null }));

        const localNonSeed = todosRef.current.filter((t) => !isSeedTodo(t));
        if (localNonSeed.length > 0) {
          const syncRes = await fetch('/api/todos/sync', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify({ todos: localNonSeed }),
          });
          if (!cancelled && syncRes.ok) {
            const merged = (await syncRes.json()) as Todo[];
            setTodos(merged);
          }
        } else {
          const listRes = await fetch('/api/todos', { credentials: 'include' });
          if (!cancelled && listRes.ok) {
            const remote = (await listRes.json()) as Todo[];
            if (remote.length > 0 || todosRef.current.length === 0) {
              setTodos(remote);
            }
          }
        }

        if (!cancelled) {
          setSyncStatus({
            mode: 'cloud',
            syncing: false,
            lastSyncedAt: new Date().toISOString(),
            error: null,
          });
        }
      } catch {
        // 本機純 Vite 開發環境未啟動 Functions 時，安靜降級為本機模式
      } finally {
        if (!cancelled) setAuthLoading(false);
      }
    }
    void initAuth();
    return () => {
      cancelled = true;
    };
  }, []);

  const loginWithGoogle = useCallback(() => {
    window.location.href = '/api/auth/google';
  }, []);

  const logout = useCallback(async () => {
    try {
      await fetch('/api/auth/logout', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        credentials: 'include',
      });
    } catch {
      // 忽略登出請求錯誤
    }
    try {
      localStorage.removeItem(STORAGE_TODOS_KEY);
    } catch {
      // 忽略瀏覽器隱私模式儲存限制
    }
    setTodos([]);
    setUser(null);
    userRef.current = null;
    setSyncStatus({ mode: 'local', syncing: false, lastSyncedAt: null, error: null });
  }, []);

  const syncCreatedTodosToCloud = useCallback(async (items: Todo[]) => {
    if (!userRef.current || items.length === 0) return;
    try {
      await Promise.all(
        items.map((newTodo) =>
          fetch('/api/todos', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(newTodo),
          })
        )
      );
      setSyncStatus((prev) => ({
        ...prev,
        lastSyncedAt: new Date().toISOString(),
        error: null,
      }));
    } catch {
      setSyncStatus((prev) => ({ ...prev, error: '已存於本機，雲端同步稍後重試' }));
    }
  }, []);

  const addTodo = useCallback(
    (
      rawInput: string,
      options: {
        icon?: NoteIconId;
        mode?: InputParseMode;
        respectManualIcon?: boolean;
        isVoice?: boolean;
        title?: string;
        contextNote?: string;
        tags?: string[];
        transcript?: string;
        skipAi?: boolean;
        byokConfig?: ByokConfig;
        onFallbackNotice?: (notice: string) => void;
      } = {}
    ) => {
      const trimmed = rawInput.trim();
      if (!trimmed) return { ok: false };

      const {
        icon,
        mode = 'smart',
        respectManualIcon = false,
        isVoice = false,
        title: confirmedTitle,
        contextNote: confirmedContext,
        tags: confirmedTags,
        transcript: rawTranscript,
        skipAi = false,
        byokConfig,
        onFallbackNotice,
      } = options;

      // 樂觀更新：立即建立單張卡片並插入清單，不阻塞輸入流暢度
      const fallbackParsed = parseVoiceOrTextNote(trimmed, isVoice);
      const now = new Date().toISOString();
      const optimisticId = crypto.randomUUID();
      const optimisticTodo: Todo = {
        id: optimisticId,
        title: skipAi && confirmedTitle ? confirmedTitle : fallbackParsed.title,
        contextNote:
          skipAi && confirmedContext !== undefined
            ? confirmedContext
            : fallbackParsed.contextNote,
        transcript: rawTranscript ?? fallbackParsed.transcript,
        tags: skipAi && confirmedTags ? confirmedTags : fallbackParsed.tags,
        icon: respectManualIcon ? icon : (fallbackParsed.icon ?? icon),
        completed: false,
        order: 0,
        createdAt: now,
        updatedAt: now,
      };

      setTodos((prev) => [
        optimisticTodo,
        ...prev.map((item, idx) => ({ ...item, order: idx + 1 })),
      ]);

      const shouldRunByok = !skipAi && mode === 'smart' && byokConfig?.enabled;
      let fallbackNotice: string | undefined = undefined;

      if (shouldRunByok && !byokConfig.apiKey.trim() && byokConfig.provider !== 'ollama') {
        fallbackNotice = 'AI 金鑰尚未解鎖或未填寫，已改用本機規則整理。';
      }

      if (!shouldRunByok || fallbackNotice) {
        void syncCreatedTodosToCloud([optimisticTodo]);
        return { ok: true, fallbackNotice };
      }

      // 智慧模式（未於草稿確認時）：於背景執行 BYOK AI 校正與整理，完成後更新此卡片
      setAiPendingIds((prev) => [...prev, optimisticId]);

      void (async () => {
        let parsedItem: ParsedNoteInput | null = null;
        let bgFallbackNotice: string | undefined = undefined;

        try {
          const byokResult = await parseNoteWithByok(trimmed, byokConfig);
          if (byokResult) {
            parsedItem = byokResult;
          } else {
            bgFallbackNotice = 'AI 未回傳有效整理結果，已改用本機規則整理。';
          }
        } catch (err) {
          const reason = err instanceof Error ? err.message : '連線異常';
          bgFallbackNotice = `AI 智慧分析失敗（${reason}），已改用本機規則整理。`;
        } finally {
          setAiPendingIds((prev) => prev.filter((id) => id !== optimisticId));
        }

        const existingIndex = todosRef.current.findIndex((t) => t.id === optimisticId);
        if (existingIndex === -1) {
          // 卡片已在背景解析期間被使用者刪除，略過更新與雲端建立
          editedWhilePendingRef.current.delete(optimisticId);
          return;
        }

        const wasEdited = editedWhilePendingRef.current.has(optimisticId);
        editedWhilePendingRef.current.delete(optimisticId);

        const currentCard = todosRef.current[existingIndex];

        if (!parsedItem || wasEdited) {
          if (bgFallbackNotice) {
            onFallbackNotice?.(bgFallbackNotice);
          }
          void syncCreatedTodosToCloud([currentCard]);
          return;
        }

        const finishedAt = new Date().toISOString();
        const updatedTodo: Todo = {
          id: optimisticId,
          title: parsedItem.title,
          contextNote: parsedItem.contextNote,
          transcript: rawTranscript ?? parsedItem.transcript,
          tags: parsedItem.tags,
          icon: respectManualIcon ? currentCard.icon : (parsedItem.icon ?? icon),
          completed: currentCard.completed,
          order: existingIndex,
          createdAt: currentCard.createdAt,
          updatedAt: finishedAt,
        };

        setTodos((prev) =>
          prev.map((item) => (item.id === optimisticId ? updatedTodo : item))
        );

        void syncCreatedTodosToCloud([updatedTodo]);
      })();

      return { ok: true };
    },
    [syncCreatedTodosToCloud]
  );

  const updateTodo = useCallback(
    async (
      id: string,
      patch: Partial<Pick<Todo, 'title' | 'contextNote' | 'tags' | 'icon' | 'completed'>>
    ) => {
      if (aiPendingIdsRef.current.includes(id)) {
        editedWhilePendingRef.current.add(id);
      }
      const now = new Date().toISOString();
      setTodos((prev) =>
        prev.map((item) =>
          item.id === id
            ? {
              ...item,
              ...patch,
              updatedAt: now,
            }
            : item
        )
      );

      if (userRef.current) {
        try {
          await fetch(`/api/todos/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            credentials: 'include',
            body: JSON.stringify(patch),
          });
        } catch {
          setSyncStatus((prev) => ({ ...prev, error: '更新已暫存本機，雲端同步失敗' }));
        }
      }
    },
    []
  );

  const toggleTodo = useCallback(async (id: string) => {
    const target = todosRef.current.find((t) => t.id === id);
    if (!target) return;
    const nextCompleted = !target.completed;
    const now = new Date().toISOString();

    setTodos((prev) =>
      prev.map((item) =>
        item.id === id
          ? { ...item, completed: nextCompleted, updatedAt: now }
          : item
      )
    );

    if (userRef.current) {
      try {
        await fetch(`/api/todos/${id}/toggle`, {
          method: 'PATCH',
          credentials: 'include',
        });
      } catch {
        setSyncStatus((prev) => ({ ...prev, error: '狀態已暫存本機，雲端同步失敗' }));
      }
    }
  }, []);

  const deleteTodo = useCallback(async (id: string) => {
    setTodos((prev) => prev.filter((item) => item.id !== id));

    if (userRef.current) {
      try {
        await fetch(`/api/todos/${id}`, {
          method: 'DELETE',
          credentials: 'include',
        });
      } catch {
        setSyncStatus((prev) => ({ ...prev, error: '刪除已套用本機，雲端同步失敗' }));
      }
    }
  }, []);

  const reorderTodos = useCallback(async (orderedTodos: Todo[]) => {
    const normalized = orderedTodos.map((item, index) => ({
      ...item,
      order: index,
    }));
    setTodos(normalized);

    if (userRef.current) {
      try {
        await fetch('/api/todos/reorder', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify({ todoIds: normalized.map((t) => t.id) }),
        });
      } catch {
        setSyncStatus((prev) => ({ ...prev, error: '排序已套用本機，雲端同步失敗' }));
      }
    }
  }, []);

  const restoreTodo = useCallback(async (restoredItem: Todo) => {
    setTodos((prev) => {
      if (prev.some((t) => t.id === restoredItem.id)) return prev;
      return [restoredItem, ...prev];
    });

    if (userRef.current) {
      try {
        await fetch('/api/todos', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          credentials: 'include',
          body: JSON.stringify(restoredItem),
        });
      } catch {
        setSyncStatus((prev) => ({ ...prev, error: '復原已套用本機，雲端同步稍後重試' }));
      }
    }
  }, []);

  const loadSeedTodos = useCallback(async () => {
    const seeds = getSeedTodos();
    setTodos((prev) => (prev.length === 0 ? seeds : prev));

    if (userRef.current && todosRef.current.length === 0) {
      try {
        await Promise.all(
          seeds.map((item) =>
            fetch('/api/todos', {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              credentials: 'include',
              body: JSON.stringify(item),
            })
          )
        );
      } catch {
        setSyncStatus((prev) => ({ ...prev, error: '範例已載入本機，雲端同步稍後重試' }));
      }
    }
  }, []);

  const clearSeedTodos = useCallback(async () => {
    const seedIds = todosRef.current.filter(isSeedTodo).map((t) => t.id);
    if (seedIds.length === 0) return;

    setTodos((prev) => prev.filter((item) => !isSeedTodo(item)));

    if (userRef.current) {
      try {
        await Promise.all(
          seedIds.map((id) =>
            fetch(`/api/todos/${id}`, {
              method: 'DELETE',
              credentials: 'include',
            })
          )
        );
      } catch {
        setSyncStatus((prev) => ({ ...prev, error: '已清除本機範例，雲端同步稍後重試' }));
      }
    }
  }, []);

  return {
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
  };
}
