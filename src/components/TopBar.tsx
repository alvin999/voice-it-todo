import { BookText, Cloud, HardDrive, KeyRound, Lock } from 'lucide-react';
import type { AuthUser, ByokConfig, SyncStatus } from '../types';
import { PROVIDER_PRESETS } from '../utils/byokAi';

export interface TopBarProps {
  activeGlossaryCount: number;
  byokConfig: ByokConfig;
  byokLocked: boolean;
  user: AuthUser | null;
  authLoading: boolean;
  syncStatus: SyncStatus;
  onOpenGlossary: () => void;
  onOpenByok: () => void;
  onOpenSync: () => void;
}

export function TopBar({
  activeGlossaryCount,
  byokConfig,
  byokLocked,
  user,
  authLoading,
  syncStatus,
  onOpenGlossary,
  onOpenByok,
  onOpenSync,
}: TopBarProps) {
  return (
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
          onClick={onOpenGlossary}
          title="管理語音錯字自動替換詞庫"
        >
          <BookText size={14} />
          <span>
            語音詞庫
            {activeGlossaryCount > 0 ? ` (${activeGlossaryCount})` : ''}
          </span>
        </button>

        <button
          type="button"
          className={`sync-pill ${byokConfig.enabled && !byokLocked ? 'is-cloud' : ''}`}
          onClick={onOpenByok}
          title="設定 AI 金鑰 (Ollama / Groq / Gemini / OpenAI / Claude)"
        >
          {byokLocked ? <Lock size={14} /> : <KeyRound size={14} />}
          <span>
            {byokLocked
              ? 'AI 已鎖定'
              : byokConfig.enabled
                ? `AI: ${PROVIDER_PRESETS[byokConfig.provider].label}`
                : 'AI 金鑰'}
          </span>
        </button>

        <button
          type="button"
          className={`sync-pill ${syncStatus.mode === 'cloud' ? 'is-cloud' : ''} ${
            syncStatus.error ? 'has-error' : ''
          }`}
          onClick={onOpenSync}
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
  );
}
