import React, { useRef, useState } from 'react';
import { useSortable } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import {
  Check,
  ChevronDown,
  ChevronUp,
  GripVertical,
  Mic,
  MicOff,
  Pencil,
  Plus,
  Sparkles,
  Trash2,
  Wand2,
  X,
} from 'lucide-react';
import { IconPickerPopover } from './IconPickerPopover';
import { useVoiceInput } from '../hooks/useVoiceInput';
import type {
  ByokConfig,
  GlossaryEntry,
  Todo,
  VoiceEditSuggestion,
} from '../types';
import { editTodoWithVoice } from '../utils/byokAi';
import { mergeHashtags } from '../utils/hashtagParser';
import { parseLocalVoiceEdit } from '../utils/localVoiceEdit';
import { getNoteIconMeta, NOTE_ICON_META } from '../utils/noteIcons';
import { applyGlossary } from '../utils/voiceGlossary';

function formatRelativeDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  return date.toLocaleString('zh-TW', {
    month: 'numeric',
    day: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });
}

export interface SortableNoteCardProps {
  todo: Todo;
  canReorder?: boolean;
  isAiPending?: boolean;
  glossary: GlossaryEntry[];
  byokConfig: ByokConfig;
  byokLocked: boolean;
  onToggle: (id: string) => void;
  onDelete: (id: string) => void;
  onUpdate: (
    id: string,
    patch: Partial<Pick<Todo, 'title' | 'contextNote' | 'icon' | 'tags'>>
  ) => void;
}

export function SortableNoteCard({
  todo,
  canReorder = true,
  isAiPending = false,
  glossary,
  byokConfig,
  byokLocked,
  onToggle,
  onDelete,
  onUpdate,
}: SortableNoteCardProps) {
  const [expanded, setExpanded] = useState(false);
  const [editing, setEditing] = useState(false);
  const [iconPickerOpen, setIconPickerOpen] = useState(false);
  const [editTitle, setEditTitle] = useState(todo.title);
  const [editContext, setEditContext] = useState(todo.contextNote);

  // 卡片編輯抽屜欄位麥克風（title / context）與語音指令修改狀態
  const [activeFieldMic, setActiveFieldMic] = useState<'title' | 'context' | null>(null);
  const [voiceEditOpen, setVoiceEditOpen] = useState(false);
  const [voiceInstruction, setVoiceInstruction] = useState('');
  const [voiceEditLoading, setVoiceEditLoading] = useState(false);
  const [voiceEditError, setVoiceEditError] = useState<string | null>(null);
  const [voiceSuggestion, setVoiceSuggestion] = useState<VoiceEditSuggestion | null>(null);

  const glossaryRef = useRef(glossary);
  glossaryRef.current = glossary;
  const activeFieldMicRef = useRef(activeFieldMic);
  activeFieldMicRef.current = activeFieldMic;

  const canUseAi = byokConfig.enabled && !byokLocked;

  const fieldVoice = useVoiceInput({
    lang: 'zh-TW',
    continuous: false,
    maxAlternatives: 5,
    byokConfig,
    byokLocked,
    onFinalTranscript: (rawChunk) => {
      const { text: cleanChunk } = applyGlossary(rawChunk, glossaryRef.current);
      const target = activeFieldMicRef.current;
      if (target === 'title') {
        setEditTitle((prev) => (prev.trim() ? `${prev.trimEnd()} ${cleanChunk}` : cleanChunk));
      } else if (target === 'context') {
        setEditContext((prev) => (prev.trim() ? `${prev.trimEnd()} ${cleanChunk}` : cleanChunk));
      }
      setActiveFieldMic(null);
    },
  });

  const commandVoice = useVoiceInput({
    lang: 'zh-TW',
    continuous: false,
    maxAlternatives: 5,
    byokConfig,
    byokLocked,
    onFinalTranscript: (rawChunk) => {
      const { text: cleanChunk } = applyGlossary(rawChunk, glossaryRef.current);
      setVoiceInstruction((prev) =>
        prev.trim() ? `${prev.trimEnd()} ${cleanChunk}` : cleanChunk
      );
      setVoiceEditError(null);
    },
  });

  const {
    attributes,
    listeners,
    setNodeRef,
    transform,
    transition,
    isDragging,
  } = useSortable({ id: todo.id });

  const style: React.CSSProperties = {
    transform: CSS.Transform.toString(transform),
    transition,
  };

  const hasDetails = Boolean(todo.contextNote || todo.transcript);
  const iconMeta = getNoteIconMeta(todo.icon);

  const handleSaveEdit = () => {
    // 檢查編輯內容中是否包含 #標籤 並提煉至 tags
    const extractedTags = mergeHashtags(todo.tags, `${editTitle} ${editContext}`);

    const nextTitle = editTitle.trim();
    if (!nextTitle) return;
    onUpdate(todo.id, {
      title: nextTitle,
      contextNote: editContext.trim(),
      tags: extractedTags,
    });
    setEditing(false);
    if (fieldVoice.isListening) {
      fieldVoice.stop();
    }
    setActiveFieldMic(null);
  };

  const startEditing = () => {
    setEditTitle(todo.title);
    setEditContext(todo.contextNote);
    setExpanded(true);
    setEditing(true);
    setVoiceEditOpen(false);
  };

  const toggleFieldMic = (field: 'title' | 'context') => {
    if (fieldVoice.isListening && activeFieldMic === field) {
      fieldVoice.stop();
      setActiveFieldMic(null);
      return;
    }
    if (fieldVoice.isListening) {
      fieldVoice.stop();
    }
    setActiveFieldMic(field);
    fieldVoice.start();
  };

  const openVoiceEdit = () => {
    const nextOpen = !voiceEditOpen;
    setVoiceEditOpen(nextOpen);
    if (nextOpen) {
      setExpanded(true);
      setEditing(false);
      setVoiceSuggestion(null);
      setVoiceEditError(null);
      if (commandVoice.isSupported && !commandVoice.isListening) {
        commandVoice.start();
      }
    } else if (commandVoice.isListening) {
      commandVoice.stop();
    }
  };

  const handleDirectAppendContext = () => {
    const addition = voiceInstruction.trim();
    if (!addition) return;
    if (commandVoice.isListening) {
      commandVoice.stop();
    }
    const nextContext = todo.contextNote.trim()
      ? `${todo.contextNote.trimEnd()}\n${addition}`
      : addition;
    onUpdate(todo.id, { contextNote: nextContext });
    setVoiceInstruction('');
    setVoiceSuggestion(null);
    setVoiceEditError(null);
    setVoiceEditOpen(false);
  };

  const handleSendToEditForm = () => {
    if (commandVoice.isListening) {
      commandVoice.stop();
    }
    const extra = voiceInstruction.trim();
    setEditTitle(todo.title);
    setEditContext(
      extra
        ? todo.contextNote.trim()
          ? `${todo.contextNote.trimEnd()}\n${extra}`
          : extra
        : todo.contextNote
    );
    setExpanded(true);
    setEditing(true);
    setVoiceEditOpen(false);
    setVoiceSuggestion(null);
    setVoiceEditError(null);
    setVoiceInstruction('');
  };

  const handleRunVoiceEdit = async () => {
    const instruction = voiceInstruction.trim();
    if (!instruction || voiceEditLoading) return;
    if (commandVoice.isListening) {
      commandVoice.stop();
    }

    if (!canUseAi) {
      // 未設定或鎖定 AI 金鑰時，先以本機規則嘗試解析語音修改指令
      const localRes = parseLocalVoiceEdit(todo, instruction);
      if (localRes.matched) {
        setVoiceEditError(null);
        setVoiceSuggestion(localRes.suggestion);
      } else if (localRes.reason) {
        setVoiceSuggestion(null);
        setVoiceEditError(localRes.reason);
      } else {
        setVoiceEditError(null);
        setVoiceSuggestion({
          title: todo.title,
          contextNote: todo.contextNote.trim()
            ? `${todo.contextNote.trimEnd()}\n${instruction}`
            : instruction,
          tags: todo.tags,
          icon: todo.icon,
          summary: '語音補充預覽（可直接微調標題或脈絡後再套用）',
        });
      }
      return;
    }

    setVoiceEditLoading(true);
    setVoiceEditError(null);
    setVoiceSuggestion(null);
    try {
      const suggestion = await editTodoWithVoice(todo, instruction, byokConfig);
      setVoiceSuggestion(suggestion);
    } catch (err) {
      setVoiceEditError(
        err instanceof Error ? err.message : 'AI 語音修改失敗，請稍後再試或改用手動編輯'
      );
    } finally {
      setVoiceEditLoading(false);
    }
  };

  const handleApplyVoiceSuggestion = () => {
    if (!voiceSuggestion) return;
    const nextTitle = voiceSuggestion.title.trim();
    if (!nextTitle) return;

    const nextContext = voiceSuggestion.contextNote.trim();
    // 檢查預覽微調後的內容中是否包含 #標籤 並合併去重至 tags
    const mergedTags = mergeHashtags(
      voiceSuggestion.tags,
      `${nextTitle} ${nextContext}`
    );

    onUpdate(todo.id, {
      title: nextTitle,
      contextNote: nextContext,
      tags: mergedTags,
      icon: voiceSuggestion.icon,
    });
    setVoiceSuggestion(null);
    setVoiceEditError(null);
    setVoiceInstruction('');
    setVoiceEditOpen(false);
  };

  return (
    <article
      ref={setNodeRef}
      style={style}
      className={`note-card ${todo.completed ? 'is-completed' : ''} ${
        isDragging ? 'is-dragging' : ''
      } ${iconPickerOpen ? 'is-picker-open' : ''}`}
    >
      <div className="note-main">
        {canReorder ? (
          <button
            type="button"
            className="drag-handle"
            aria-label="拖曳調整順序"
            {...attributes}
            {...listeners}
          >
            <GripVertical size={16} />
          </button>
        ) : (
          <div className="drag-handle is-disabled" title="清除搜尋並切換至全部時可拖曳排序">
            <GripVertical size={16} />
          </div>
        )}

        <button
          type="button"
          className={`check-btn ${todo.completed ? 'is-checked' : ''}`}
          aria-label={todo.completed ? '標記為未完成' : '標記為已完成'}
          onClick={() => onToggle(todo.id)}
        >
          {todo.completed && <Check size={14} strokeWidth={3} />}
        </button>

        <div
          className="note-content"
          onClick={() => setExpanded((prev) => !prev)}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              setExpanded((prev) => !prev);
            }
          }}
        >
          <div className="note-title-row">
            <IconPickerPopover
              value={todo.icon}
              onChange={(icon) => onUpdate(todo.id, { icon })}
              onOpenChange={setIconPickerOpen}
              triggerLabel={`選擇圖示（目前：${iconMeta.label}）`}
            />
            <div className="note-title">{todo.title}</div>
          </div>

          {(todo.contextNote || todo.tags.length > 0 || todo.transcript || isAiPending) && (
            <div className="note-meta-row">
              {isAiPending && (
                <span className="ai-pending-badge">
                  <Sparkles size={11} />
                  AI 整理中…
                </span>
              )}
              {todo.tags.map((tag) => (
                <span key={tag} className="tag-pill">
                  {tag}
                </span>
              ))}
              {hasDetails && !expanded && (
                <span className="context-badge">
                  <Sparkles size={11} />
                  {todo.contextNote ? '含脈絡備註' : '含語音原文'}
                </span>
              )}
              {!expanded && todo.contextNote && (
                <span className="note-preview">{todo.contextNote}</span>
              )}
            </div>
          )}
        </div>

        <div className="note-actions">
          <button
            type="button"
            className="icon-btn"
            aria-label={expanded ? '收合細節' : '展開脈絡細節'}
            data-tooltip={expanded ? '收合細節' : '展開脈絡細節'}
            onClick={() => setExpanded((prev) => !prev)}
          >
            {expanded ? <ChevronUp size={16} /> : <ChevronDown size={16} />}
            <span className="icon-btn-label">{expanded ? '收合' : '細節'}</span>
          </button>
          <button
            type="button"
            className={`icon-btn ${voiceEditOpen ? 'is-voice-active' : ''}`}
            aria-label="用語音修改待辦"
            data-tooltip={
              canUseAi
                ? '語音指令修改（AI 預覽）'
                : '語音修改或補充脈絡'
            }
            onClick={openVoiceEdit}
            disabled={!commandVoice.isSupported}
          >
            <Mic size={15} />
            <span className="icon-btn-label">語音</span>
          </button>
          <button
            type="button"
            className="icon-btn"
            aria-label="編輯待辦與脈絡"
            data-tooltip="編輯待辦與脈絡"
            onClick={startEditing}
          >
            <Pencil size={15} />
            <span className="icon-btn-label">編輯</span>
          </button>
          <button
            type="button"
            className="icon-btn danger"
            aria-label="刪除待辦"
            data-tooltip="刪除待辦"
            onClick={() => onDelete(todo.id)}
          >
            <Trash2 size={15} />
            <span className="icon-btn-label">刪除</span>
          </button>
        </div>
      </div>

      {expanded && (
        <div className="note-drawer">
          {voiceEditOpen && (
            <div className="card-voice-edit-panel">
              <div className="card-voice-edit-head">
                <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                  <Mic size={14} />
                  <span>
                    {canUseAi
                      ? '語音指令修改（例如：「把禮拜三改成禮拜五，順便備註帶發票」）'
                      : '語音修改／補充（可說「把 A 改成 B」、「刪掉 A」，或直接補充脈絡）'}
                  </span>
                </div>
                <button
                  type="button"
                  className="icon-btn"
                  style={{ width: 22, height: 22 }}
                  onClick={() => {
                    if (commandVoice.isListening) commandVoice.stop();
                    setVoiceEditOpen(false);
                  }}
                  aria-label="關閉語音修改"
                >
                  <X size={13} />
                </button>
              </div>

              <div className="card-voice-input-row">
                <input
                  type="text"
                  className="drawer-input"
                  value={voiceInstruction}
                  onChange={(e) => setVoiceInstruction(e.target.value)}
                  placeholder={
                    commandVoice.isListening
                      ? commandVoice.interimText || '正在聆聽修改指令...'
                      : '說出或輸入想修改的內容...'
                  }
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      void handleRunVoiceEdit();
                    }
                  }}
                />
                <button
                  type="button"
                  className={`voice-mini-mic ${commandVoice.isListening ? 'is-listening' : ''}`}
                  onClick={commandVoice.toggle}
                  title={commandVoice.isListening ? '停止錄音' : '開始口述指令'}
                  aria-label="口述修改指令"
                >
                  {commandVoice.isListening ? <MicOff size={15} /> : <Mic size={15} />}
                </button>
              </div>

              <div className="card-voice-actions">
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                  disabled={voiceEditLoading}
                  onClick={handleSendToEditForm}
                  title="開啟編輯表單手動修改標題、脈絡或圖示"
                >
                  <Pencil size={13} />
                  <span>帶入編輯框</span>
                </button>
                <button
                  type="button"
                  className="btn-secondary"
                  style={{ padding: '6px 10px', fontSize: '0.8rem' }}
                  disabled={!voiceInstruction.trim() || voiceEditLoading}
                  onClick={handleDirectAppendContext}
                  title="不經解析，直接附加至脈絡備註"
                >
                  <Plus size={14} />
                  <span>直接附加</span>
                </button>
                <button
                  type="button"
                  className="btn-primary"
                  style={{ padding: '6px 12px', fontSize: '0.8rem' }}
                  disabled={!voiceInstruction.trim() || voiceEditLoading}
                  onClick={() => void handleRunVoiceEdit()}
                >
                  <Wand2 size={14} />
                  <span>
                    {voiceEditLoading
                      ? '解析中...'
                      : canUseAi
                        ? 'AI 預覽修改'
                        : '預覽修改'}
                  </span>
                </button>
              </div>

              {(voiceEditError ||
                commandVoice.diagnosticError ||
                fieldVoice.diagnosticError) && (
                <div className="voice-edit-error">
                  <div>
                    {voiceEditError ||
                      commandVoice.diagnosticError?.message ||
                      fieldVoice.diagnosticError?.message}
                  </div>
                  {(commandVoice.diagnosticError?.detail ||
                    fieldVoice.diagnosticError?.detail) && (
                    <div style={{ fontSize: '0.78rem', opacity: 0.9, marginTop: 2 }}>
                      {commandVoice.diagnosticError?.detail ||
                        fieldVoice.diagnosticError?.detail}
                    </div>
                  )}
                </div>
              )}

              {voiceSuggestion && (
                <div className="voice-diff-preview">
                  <div className="voice-diff-summary">
                    <Sparkles size={13} />
                    <span>{voiceSuggestion.summary}</span>
                  </div>
                  <div className="voice-diff-grid">
                    <div className="voice-diff-edit-field">
                      <div className="voice-diff-field-head">
                        <span className="voice-diff-label">標題</span>
                        {voiceSuggestion.title !== todo.title && (
                          <span className="voice-diff-old">原：{todo.title}</span>
                        )}
                      </div>
                      <input
                        type="text"
                        className="drawer-input"
                        value={voiceSuggestion.title}
                        onChange={(e) =>
                          setVoiceSuggestion((prev) =>
                            prev ? { ...prev, title: e.target.value } : prev
                          )
                        }
                        placeholder="待辦標題不可空白"
                      />
                    </div>
                    <div className="voice-diff-edit-field">
                      <div className="voice-diff-field-head">
                        <span className="voice-diff-label">脈絡</span>
                        {voiceSuggestion.contextNote !== todo.contextNote && (
                          <span className="voice-diff-old">
                            原：{todo.contextNote || '（空白）'}
                          </span>
                        )}
                      </div>
                      <textarea
                        className="drawer-textarea voice-diff-textarea"
                        rows={2}
                        value={voiceSuggestion.contextNote}
                        onChange={(e) =>
                          setVoiceSuggestion((prev) =>
                            prev ? { ...prev, contextNote: e.target.value } : prev
                          )
                        }
                        placeholder="補充原因、對象、型號或期限..."
                      />
                    </div>
                    {voiceSuggestion.tags.join(',') !== todo.tags.join(',') && (
                      <div className="voice-diff-row">
                        <span className="voice-diff-label">標籤</span>
                        <span className="voice-diff-old">
                          {todo.tags.join('、') || '（無）'}
                        </span>
                        <span className="voice-diff-arrow">→</span>
                        <span className="voice-diff-new">
                          {voiceSuggestion.tags.join('、') || '（無）'}
                        </span>
                      </div>
                    )}
                    {voiceSuggestion.icon && voiceSuggestion.icon !== todo.icon && (
                      <div className="voice-diff-row">
                        <span className="voice-diff-label">圖示</span>
                        <span className="voice-diff-old">
                          {getNoteIconMeta(todo.icon).label}
                        </span>
                        <span className="voice-diff-arrow">→</span>
                        <span className="voice-diff-new">
                          {getNoteIconMeta(voiceSuggestion.icon).label}
                        </span>
                      </div>
                    )}
                  </div>
                  <div className="voice-diff-actions">
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => setVoiceSuggestion(null)}
                    >
                      捨棄
                    </button>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!voiceSuggestion.title.trim()}
                      onClick={handleApplyVoiceSuggestion}
                    >
                      <Check size={14} />
                      <span>套用變更</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}

          {editing ? (
            <div className="drawer-edit-form">
              <div>
                <div className="drawer-label-row">
                  <div className="drawer-section-label">標題</div>
                  {fieldVoice.isSupported && (
                    <button
                      type="button"
                      className={`drawer-field-mic ${
                        fieldVoice.isListening && activeFieldMic === 'title'
                          ? 'is-listening'
                          : ''
                      }`}
                      onClick={() => toggleFieldMic('title')}
                      title="用語音追加標題文字"
                    >
                      {fieldVoice.isListening && activeFieldMic === 'title' ? (
                        <MicOff size={12} />
                      ) : (
                        <Mic size={12} />
                      )}
                      <span>
                        {fieldVoice.isListening && activeFieldMic === 'title'
                          ? '聆聽中...'
                          : '語音追加'}
                      </span>
                    </button>
                  )}
                </div>
                <input
                  className="drawer-input"
                  value={editTitle}
                  onChange={(e) => setEditTitle(e.target.value)}
                  placeholder="簡短行動標題"
                />
              </div>
              <div>
                <div className="drawer-label-row">
                  <div className="drawer-section-label">
                    脈絡備註（避免過幾天忘記在記什麼）
                  </div>
                  {fieldVoice.isSupported && (
                    <button
                      type="button"
                      className={`drawer-field-mic ${
                        fieldVoice.isListening && activeFieldMic === 'context'
                          ? 'is-listening'
                          : ''
                      }`}
                      onClick={() => toggleFieldMic('context')}
                      title="用語音追加脈絡備註"
                    >
                      {fieldVoice.isListening && activeFieldMic === 'context' ? (
                        <MicOff size={12} />
                      ) : (
                        <Mic size={12} />
                      )}
                      <span>
                        {fieldVoice.isListening && activeFieldMic === 'context'
                          ? '聆聽中...'
                          : '語音追加'}
                      </span>
                    </button>
                  )}
                </div>
                <textarea
                  className="drawer-textarea"
                  value={editContext}
                  onChange={(e) => setEditContext(e.target.value)}
                  placeholder="補充原因、對象、型號或期限..."
                />
              </div>
              <div>
                <div className="drawer-section-label">圖示</div>
                <div className="icon-picker-grid">
                  {NOTE_ICON_META.map((item) => {
                    const ItemIcon = item.Icon;
                    const isActive = iconMeta.id === item.id;
                    return (
                      <button
                        key={item.id}
                        type="button"
                        className={`icon-picker-btn ${isActive ? 'is-active' : ''}`}
                        data-tooltip={item.label}
                        aria-label={`選擇圖示 ${item.label}`}
                        onClick={() => onUpdate(todo.id, { icon: item.id })}
                      >
                        <ItemIcon size={14} />
                        <span className="icon-picker-label">{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <div className="drawer-footer" style={{ justifyContent: 'flex-end' }}>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => {
                      if (fieldVoice.isListening) fieldVoice.stop();
                      setActiveFieldMic(null);
                      setEditing(false);
                    }}
                  >
                    取消
                  </button>
                  <button
                    type="button"
                    className="btn-primary"
                    onClick={handleSaveEdit}
                  >
                    儲存變更
                  </button>
                </div>
              </div>
            </div>
          ) : (
            <>
              <div>
                <div className="drawer-section-label">脈絡備註</div>
                <div className="drawer-context-text">
                  {todo.contextNote || '尚無補充脈絡，點擊右側編輯按鈕可新增。'}
                </div>
              </div>

              {todo.transcript && (
                <div>
                  <div className="drawer-section-label">原始口述逐字稿</div>
                  <div className="transcript-box">
                    <Mic size={14} style={{ flexShrink: 0, marginTop: 3 }} />
                    <span>{todo.transcript}</span>
                  </div>
                </div>
              )}

              <div className="drawer-footer">
                <span className="timestamp-text">
                  建立於 {formatRelativeDate(todo.createdAt)}
                </span>
              </div>
            </>
          )}
        </div>
      )}
    </article>
  );
}
