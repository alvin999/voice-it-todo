import {
  Mic,
  MicOff,
  Plus,
  RotateCcw,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { IconPickerPopover } from './IconPickerPopover';
import { VoiceSegmentEditor } from './VoiceSegmentEditor';
import type { useDraftComposer } from '../hooks/useDraftComposer';
import type { VoiceEngine } from '../types';
import { getNoteIconMeta } from '../utils/noteIcons';

export interface NoteComposerProps {
  composer: ReturnType<typeof useDraftComposer>;
  byokEnabled: boolean;
  byokLocked: boolean;
  onOpenTemplateModal: () => void;
  onOpenByok: () => void;
  onSwitchVoiceEngine: (engine: VoiceEngine) => void;
  onLearnGlossary: (wrong: string, correct: string) => void;
}

export function NoteComposer({
  composer,
  byokEnabled,
  byokLocked,
  onOpenTemplateModal,
  onOpenByok,
  onSwitchVoiceEngine,
  onLearnGlossary,
}: NoteComposerProps) {
  const {
    draftTitle,
    setDraftTitle,
    draftContext,
    setDraftContext,
    titleInputRef,
    contextInputRef,
    selectedIcon,
    hasManualIcon,
    parseMode,
    setParseMode,
    liveDraftHashtags,
    templatePrompt,
    setTemplatePrompt,
    voiceSegments,
    canUndoSegment,
    rerecordingSegmentId,
    voiceCommandsEnabled,
    setVoiceCommandsEnabled,
    commandUndoNotice,
    isProofreading,
    isOrganizingDraft,
    rawVoiceTranscript,
    hasAiOrganizedDraft,
    hasProofreadBackup,
    voice,
    rerecordVoice,
    handleSubmit,
    handleSelectAlternative,
    handleEditSegmentText,
    handleRevertSegmentGlossary,
    handleRerecordSegment,
    handleDeleteSegment,
    handleUndoSegment,
    handleApplyCommandUndo,
    handleProofreadDraft,
    handleRevertProofread,
    organizeDraftWithAi,
    handleSelectIcon,
    handleAppendTemplate,
    handleReplaceTemplate,
  } = composer;

  const isSmartAiReady = parseMode === 'smart' && byokEnabled && !byokLocked;
  const isSmartAiLocked = parseMode === 'smart' && byokEnabled && byokLocked;

  return (
    <form
      className={`composer-card ${voice.isListening ? 'is-listening' : ''}`}
      onSubmit={handleSubmit}
    >
      <div className="composer-input-row">
        <div
          className="composer-fields"
          onClick={(e) => {
            if (e.target === e.currentTarget && !draftTitle.trim()) {
              titleInputRef.current?.focus();
            }
          }}
        >
          <input
            ref={titleInputRef}
            type="text"
            className="composer-title-input"
            value={draftTitle}
            placeholder="想記下什麼待辦？（或點擊右側麥克風直接口述）"
            onChange={(e) => setDraftTitle(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                if (e.ctrlKey || e.metaKey) {
                  e.preventDefault();
                  void handleSubmit();
                } else {
                  e.preventDefault();
                  contextInputRef.current?.focus();
                }
              } else if (e.key === 'ArrowDown') {
                e.preventDefault();
                contextInputRef.current?.focus();
                contextInputRef.current?.setSelectionRange(0, 0);
              } else if (e.key === 'ArrowRight') {
                const input = e.currentTarget;
                if (input.selectionStart === input.value.length && input.selectionEnd === input.value.length) {
                  e.preventDefault();
                  contextInputRef.current?.focus();
                  contextInputRef.current?.setSelectionRange(0, 0);
                }
              }
            }}
          />
          <textarea
            ref={contextInputRef}
            className="composer-context-textarea"
            value={draftContext}
            placeholder="補充原因、對象、型號或期限，避免過幾天忘記..."
            onChange={(e) => setDraftContext(e.target.value)}
            onMouseDown={(e) => {
              // 輸入框皆為空白時，點選內文自動導向標題輸入
              if (!draftTitle.trim() && !draftContext.trim()) {
                e.preventDefault();
                titleInputRef.current?.focus();
              }
            }}
            onFocus={() => {
              if (!draftTitle.trim() && !draftContext.trim()) {
                titleInputRef.current?.focus();
              }
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                e.preventDefault();
                void handleSubmit();
              } else if (e.key === 'Backspace') {
                const textarea = e.currentTarget;
                if (textarea.selectionStart === 0 && textarea.selectionEnd === 0) {
                  e.preventDefault();
                  titleInputRef.current?.focus();
                  const len = titleInputRef.current?.value.length ?? 0;
                  titleInputRef.current?.setSelectionRange(len, len);
                }
              } else if (e.key === 'ArrowUp') {
                const textarea = e.currentTarget;
                const textBeforeCursor = textarea.value.slice(0, textarea.selectionStart);
                if (!textBeforeCursor.includes('\n')) {
                  e.preventDefault();
                  titleInputRef.current?.focus();
                  const len = titleInputRef.current?.value.length ?? 0;
                  titleInputRef.current?.setSelectionRange(len, len);
                }
              } else if (e.key === 'ArrowLeft') {
                const textarea = e.currentTarget;
                if (textarea.selectionStart === 0 && textarea.selectionEnd === 0) {
                  e.preventDefault();
                  titleInputRef.current?.focus();
                  const len = titleInputRef.current?.value.length ?? 0;
                  titleInputRef.current?.setSelectionRange(len, len);
                }
              }
            }}
            rows={3}
          />

          {liveDraftHashtags.length > 0 && (
            <div className="composer-hashtag-preview">
              {liveDraftHashtags.map((tag) => (
                <span key={tag} className="tag-pill composer-hashtag-pill">
                  #{tag}
                </span>
              ))}
            </div>
          )}
        </div>

        <button
          type="button"
          className={`voice-btn ${voice.isListening ? 'is-listening' : ''}`}
          disabled={!voice.isSupported}
          onClick={voice.toggle}
          title={
            voice.isSupported
              ? voice.isListening
                ? isSmartAiReady
                  ? '停止語音輸入並由 AI 自動整理'
                  : '停止語音輸入'
                : isSmartAiReady
                  ? '開始語音輸入 (zh-TW)（停止後自動以 AI 整理）'
                  : '開始語音輸入 (zh-TW)'
              : '此瀏覽器不支援 Web Speech API'
          }
          aria-label="語音輸入"
        >
          {voice.isListening ? <MicOff size={20} /> : <Mic size={20} />}
        </button>
      </div>

      {(voice.isListening || rerecordVoice.isListening) && (
        <div className="interim-banner">
          <Mic size={14} />
          <span>
            {rerecordVoice.isListening
              ? rerecordVoice.interimText
                ? `重錄這一段：${rerecordVoice.interimText}`
                : '正在重錄這一段… 請說出正確內容'
              : voice.interimText
                ? `正在聆聽：${voice.interimText}`
                : isSmartAiReady
                  ? '正在聆聽語音… 講完後點擊右側停止鍵（或說「停止錄音」），AI 將自動整理標題與內文'
                  : isSmartAiLocked
                    ? '正在聆聽語音… AI 金鑰已鎖定，停止後僅會寫入文字（請先解鎖以啟用自動整理）'
                    : '正在聆聽語音… 請直接說出待辦與背景脈絡'}
          </span>
        </div>
      )}

      {isOrganizingDraft && (
        <div className="interim-banner" role="status">
          <Sparkles size={14} />
          <span>AI 正在校正語音內容並整理標題與內文…</span>
        </div>
      )}

      {rawVoiceTranscript && hasAiOrganizedDraft && !isOrganizingDraft && (
        <div
          className="interim-banner"
          style={{
            marginTop: 8,
            flexDirection: 'column',
            alignItems: 'stretch',
            gap: 4,
          }}
          role="region"
          aria-label="語音辨識原文對照"
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: '0.78rem', fontWeight: 600 }}>
            <Mic size={13} />
            <span>語音辨識原文（上方為 AI 校正後內容，確認無誤後即可新增）</span>
          </div>
          <div style={{ fontSize: '0.84rem', opacity: 0.85, whiteSpace: 'pre-wrap', wordBreak: 'break-word' }}>
            {rawVoiceTranscript}
          </div>
        </div>
      )}

      {(voice.diagnosticError || rerecordVoice.diagnosticError) && (() => {
        const diag = voice.diagnosticError || rerecordVoice.diagnosticError!;
        return (
          <div
            className="interim-banner"
            style={{
              marginTop: 8,
              flexDirection: 'column',
              alignItems: 'flex-start',
              gap: 6,
            }}
            role="alert"
          >
            <div style={{ fontWeight: 600 }}>{diag.message}</div>
            {diag.detail && (
              <div style={{ fontSize: '0.82rem', opacity: 0.9 }}>{diag.detail}</div>
            )}
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginTop: 2 }}>
              {diag.suggestedAction === 'switch-to-ai' && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: '0.78rem', padding: '4px 10px' }}
                  onClick={() => {
                    voice.clearError();
                    rerecordVoice.clearError();
                    onSwitchVoiceEngine('ai');
                  }}
                >
                  立即切換為 AI 語音分析
                </button>
              )}
              {diag.suggestedAction === 'switch-to-browser' && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: '0.78rem', padding: '4px 10px' }}
                  onClick={() => {
                    voice.clearError();
                    rerecordVoice.clearError();
                    onSwitchVoiceEngine('browser');
                  }}
                >
                  切回瀏覽器語音
                </button>
              )}
              {diag.suggestedAction === 'open-byok' && (
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ fontSize: '0.78rem', padding: '4px 10px' }}
                  onClick={onOpenByok}
                >
                  前往設定 AI 語音
                </button>
              )}
            </div>
          </div>
        );
      })()}

      {commandUndoNotice && (
        <div
          className="interim-banner"
          style={{ marginTop: 8, justifyContent: 'space-between' }}
          role="status"
        >
          <span>{commandUndoNotice.label}</span>
          <button
            type="button"
            className="btn-secondary"
            style={{ fontSize: '0.78rem', padding: '3px 8px' }}
            onClick={handleApplyCommandUndo}
          >
            <RotateCcw size={12} />
            <span>復原</span>
          </button>
        </div>
      )}

      <VoiceSegmentEditor
        segments={voiceSegments}
        rerecordingSegmentId={rerecordingSegmentId}
        voiceCommandsEnabled={voiceCommandsEnabled}
        onToggleVoiceCommands={setVoiceCommandsEnabled}
        onSelectAlternative={handleSelectAlternative}
        onEditSegmentText={handleEditSegmentText}
        onRevertGlossary={handleRevertSegmentGlossary}
        onLearnGlossary={onLearnGlossary}
        onRerecordSegment={handleRerecordSegment}
        onDeleteSegment={handleDeleteSegment}
        onUndoLastSegment={handleUndoSegment}
        canUndo={canUndoSegment}
      />

      {templatePrompt && (
        <div
          className="interim-banner"
          style={{
            marginTop: 8,
            justifyContent: 'space-between',
            flexWrap: 'wrap',
            gap: 8,
          }}
          role="status"
        >
          <span style={{ fontSize: '0.84rem' }}>
            已切換至「<strong>{templatePrompt.label}</strong>」，是否套用欄位範本？
          </span>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: '0.78rem', padding: '3px 8px' }}
              onClick={handleAppendTemplate}
            >
              附加於後方
            </button>
            <button
              type="button"
              className="btn-secondary"
              style={{ fontSize: '0.78rem', padding: '3px 8px' }}
              onClick={handleReplaceTemplate}
            >
              覆蓋原內容
            </button>
            <button
              type="button"
              className="icon-btn"
              style={{ width: 22, height: 22 }}
              onClick={() => setTemplatePrompt(null)}
              aria-label="忽略提示"
            >
              <X size={13} />
            </button>
          </div>
        </div>
      )}

      <div className="composer-footer">
        <div className="composer-options">
          <IconPickerPopover
            value={selectedIcon}
            onChange={handleSelectIcon}
            onOpenTemplateModal={onOpenTemplateModal}
            triggerClassName="composer-icon-btn"
            showLabelInTrigger
            triggerLabel={
              hasManualIcon
                ? `已手動指定圖示：${getNoteIconMeta(selectedIcon).label}`
                : '選擇便利貼圖示（智慧模式未手動選擇時將自動判斷）'
            }
          />

          <div className="mode-switch" role="group" aria-label="語音與輸入整理模式">
            <button
              type="button"
              className={`mode-switch-btn ${parseMode === 'normal' ? 'is-active' : ''}`}
              onClick={() => setParseMode('normal')}
              title="僅用本機規則純整理，不呼叫 AI、不自動判斷圖示"
            >
              一般整理
            </button>
            <button
              type="button"
              className={`mode-switch-btn ${parseMode === 'smart' ? 'is-active' : ''}`}
              onClick={() => setParseMode('smart')}
              title="AI 自動校正錯字、整理標題與內文並挑選適合的圖示"
            >
              <Sparkles size={13} />
              <span>智慧解析</span>
            </button>
          </div>
        </div>

        <div className="composer-submit-group">
          {hasProofreadBackup ? (
            <button
              type="button"
              className="btn-secondary"
              onClick={handleRevertProofread}
              title="還原至 AI 整理前的內容"
            >
              <RotateCcw size={14} />
              <span>還原整理前</span>
            </button>
          ) : (
            byokEnabled &&
            !byokLocked &&
            (draftTitle.trim() || draftContext.trim()) && (
              <>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void organizeDraftWithAi(false)}
                  disabled={isOrganizingDraft || isProofreading}
                  title="立即用 AI 分析內容，自動拆分為精簡標題與脈絡內文"
                >
                  <Sparkles size={14} />
                  <span>{isOrganizingDraft ? '分析中...' : 'AI 拆標題／內文'}</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() => void handleProofreadDraft()}
                  disabled={isProofreading || isOrganizingDraft}
                  title="只修正台灣中文同音錯字與標點，不拆分卡片"
                >
                  <Wand2 size={14} />
                  <span>{isProofreading ? '校對中...' : 'AI 錯字校對'}</span>
                </button>
              </>
            )
          )}
          <span className="shortcut-hint">
            {parseMode === 'smart' && !byokEnabled
              ? '未設定 AI 金鑰，將自動降級本機整理'
              : 'Enter 填寫脈絡・Ctrl+Enter 送出'}
          </span>
          <button
            type="submit"
            className="btn-primary"
            disabled={(!draftTitle.trim() && !draftContext.trim()) || isOrganizingDraft}
          >
            <Plus size={16} />
            <span>新增便利貼</span>
          </button>
        </div>
      </div>
    </form>
  );
}
