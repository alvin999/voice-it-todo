import { Cloud, Download, LogIn, LogOut, RefreshCw, X } from 'lucide-react';
import type { AuthUser, SyncStatus } from '../types';

export interface SyncModalProps {
  open: boolean;
  user: AuthUser | null;
  syncStatus: SyncStatus;
  onClose: () => void;
  onLogin: () => void;
  onLogout: () => Promise<void>;
  onExportJson: () => void;
  onFetchFromCloud: () => Promise<void>;
  onPushAllToCloud: () => Promise<void>;
}

export function SyncModal({
  open,
  user,
  syncStatus,
  onClose,
  onLogin,
  onLogout,
  onExportJson,
  onFetchFromCloud,
  onPushAllToCloud,
}: SyncModalProps) {
  if (!open) return null;

  return (
    <div
      className="modal-backdrop"
      onClick={onClose}
      role="presentation"
    >
      <div
        className="modal-panel"
        onClick={(e) => e.stopPropagation()}
        role="dialog"
        aria-modal="true"
        aria-labelledby="sync-modal-title"
      >
        <div className="modal-header">
          <h2 id="sync-modal-title">雲端同步與資料備份</h2>
          <button
            type="button"
            className="icon-btn"
            onClick={onClose}
            aria-label="關閉"
          >
            <X size={18} />
          </button>
        </div>

        {user ? (
          <div className="field-group">
            <div
              style={{
                display: 'flex',
                alignItems: 'center',
                gap: 12,
                padding: '12px 14px',
                borderRadius: 10,
                background: 'rgba(255, 255, 255, 0.7)',
                border: '1px solid var(--border-soft, rgba(0, 0, 0, 0.08))',
              }}
            >
              {user.avatarUrl && user.avatarUrl.startsWith('https://') && (
                <img
                  src={user.avatarUrl}
                  alt={user.name}
                  referrerPolicy="no-referrer"
                  style={{ width: 40, height: 40, borderRadius: '50%', objectFit: 'cover' }}
                />
              )}
              <div style={{ flex: 1, minWidth: 0 }}>
                <div style={{ fontWeight: 600, fontSize: 15 }}>{user.name}</div>
                <div style={{ fontSize: 12, opacity: 0.72, overflow: 'hidden', textOverflow: 'ellipsis' }}>
                  {user.email}
                </div>
              </div>
              <button
                type="button"
                className="btn-secondary"
                onClick={() => void onLogout()}
              >
                <LogOut size={14} />
                <span>登出</span>
              </button>
            </div>

            {syncStatus.error ? (
              <p className="field-help" style={{ color: 'var(--vermilion)', marginTop: 10 }}>
                {syncStatus.error}
              </p>
            ) : (
              <p className="field-help" style={{ marginTop: 10 }}>
                已啟用 Google 帳號雲端同步，所有新增與編輯會自動備份至雲端，跨裝置登入即可同步。
              </p>
            )}
          </div>
        ) : (
          <div className="field-group">
            <p className="field-help" style={{ marginBottom: 14, fontSize: 14, lineHeight: 1.6 }}>
              目前為<strong>本機儲存模式</strong>，所有資料皆存在此瀏覽器中，免登入即可使用。
              登入 Google 帳號後，系統會自動把你目前的待辦合併到雲端，方便在手機與電腦之間同步。
            </p>
            <button
              type="button"
              className="btn-primary"
              style={{ width: '100%', justifyContent: 'center', padding: '10px 16px' }}
              onClick={onLogin}
            >
              <LogIn size={16} />
              <span>使用 Google 帳號登入並同步</span>
            </button>
          </div>
        )}

        <div
          style={{
            display: 'flex',
            justifyContent: 'space-between',
            alignItems: 'center',
            gap: 8,
            flexWrap: 'wrap',
            marginTop: 18,
          }}
        >
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button
              type="button"
              className="btn-secondary"
              onClick={onExportJson}
            >
              <Download size={14} />
              <span>匯出 JSON</span>
            </button>
            {user && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void onFetchFromCloud()}
                >
                  <RefreshCw size={14} />
                  <span>從雲端更新</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void onPushAllToCloud()}
                >
                  <Cloud size={14} />
                  <span>上傳本機資料</span>
                </button>
              </>
            )}
          </div>

          <button
            type="button"
            className="btn-secondary"
            onClick={onClose}
          >
            關閉
          </button>
        </div>
      </div>
    </div>
  );
}
