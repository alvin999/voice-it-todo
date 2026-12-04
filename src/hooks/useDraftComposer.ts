import React, { useMemo, useRef, useState } from 'react';
import { useVoiceInput } from './useVoiceInput';
import type {
  ByokConfig,
  GlossaryEntry,
  InputParseMode,
  NoteIconId,
  VoiceRecognitionResult,
  VoiceSegment,
} from '../types';
import {
  parseNoteWithByok,
  proofreadTranscriptWithByok,
} from '../utils/byokAi';
import { extractHashtags } from '../utils/hashtagParser';
import {
  buildFieldSkeleton,
  getIconFieldConfig,
  getNoteIconMeta,
} from '../utils/noteIcons';
import { applyGlossary } from '../utils/voiceGlossary';

export interface AddTodoOptions {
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
}

export interface AddTodoResult {
  ok: boolean;
  fallbackNotice?: string;
}

export interface UseDraftComposerOptions {
  byokConfig: ByokConfig;
  byokLocked: boolean;
  glossary: GlossaryEntry[];
  addTodo: (rawInput: string, options?: AddTodoOptions) => AddTodoResult;
  showToast: (message: string, variant?: 'error' | 'info') => void;
  onClearAiNotice: () => void;
}

export function useDraftComposer({
  byokConfig,
  byokLocked,
  glossary,
  addTodo,
  showToast,
  onClearAiNotice,
}: UseDraftComposerOptions) {
  const [draftTitle, setDraftTitle] = useState('');
  const [draftContext, setDraftContext] = useState('');
  const titleInputRef = useRef<HTMLInputElement>(null);
  const contextInputRef = useRef<HTMLTextAreaElement>(null);
  const [selectedIcon, setSelectedIcon] = useState<NoteIconId>('sticky-note');
  const [hasManualIcon, setHasManualIcon] = useState(false);
  const [parseMode, setParseMode] = useState<InputParseMode>('smart');
  const [usedVoiceInDraft, setUsedVoiceInDraft] = useState(false);

  const lastAutoSkeletonRef = useRef<string>('');
  const [templatePrompt, setTemplatePrompt] = useState<{
    icon: NoteIconId;
    label: string;
    skeleton: string;
  } | null>(null);

  const [voiceSegments, setVoiceSegments] = useState<VoiceSegment[]>([]);
  const [segmentUndoStack, setSegmentUndoStack] = useState<
    Array<{ title: string; context: string; segments: VoiceSegment[] }>
  >([]);
  const [rerecordingSegmentId, setRerecordingSegmentId] = useState<string | null>(null);
  const [voiceCommandsEnabled, setVoiceCommandsEnabled] = useState(true);
  const [commandUndoNotice, setCommandUndoNotice] = useState<{
    label: string;
    snapshot: { title: string; context: string; segments: VoiceSegment[] };
  } | null>(null);
  const commandUndoTimerRef = useRef<number | null>(null);
  const [isProofreading, setIsProofreading] = useState(false);
  const [isOrganizingDraft, setIsOrganizingDraft] = useState(false);
  const [rawVoiceTranscript, setRawVoiceTranscript] = useState<string | null>(null);
  const [hasAiOrganizedDraft, setHasAiOrganizedDraft] = useState(false);
  const [aiDraftTags, setAiDraftTags] = useState<string[]>([]);
  const [proofreadBackup, setProofreadBackup] = useState<{
    title: string;
    context: string;
  } | null>(null);

  // 即時擷取輸入框中的 #標籤 以進行視覺渲染
  const liveDraftHashtags = useMemo(
    () => extractHashtags(`${draftTitle} ${draftContext}`),
    [draftTitle, draftContext]
  );

  const glossaryRef = useRef(glossary);
  glossaryRef.current = glossary;
  const draftTitleRef = useRef(draftTitle);
  draftTitleRef.current = draftTitle;
  const draftContextRef = useRef(draftContext);
  draftContextRef.current = draftContext;
  const voiceSegmentsRef = useRef(voiceSegments);
  voiceSegmentsRef.current = voiceSegments;
  const voiceCommandsEnabledRef = useRef(voiceCommandsEnabled);
  voiceCommandsEnabledRef.current = voiceCommandsEnabled;
  const rerecordingIdRef = useRef(rerecordingSegmentId);
  rerecordingIdRef.current = rerecordingSegmentId;
  const parseModeRef = useRef(parseMode);
  parseModeRef.current = parseMode;
  const byokConfigRef = useRef(byokConfig);
  byokConfigRef.current = byokConfig;
  const byokLockedRef = useRef(byokLocked);
  byokLockedRef.current = byokLocked;
  const hasManualIconRef = useRef(hasManualIcon);
  hasManualIconRef.current = hasManualIcon;
  const usedVoiceInDraftRef = useRef(usedVoiceInDraft);
  usedVoiceInDraftRef.current = usedVoiceInDraft;
  const isOrganizingDraftRef = useRef(isOrganizingDraft);
  isOrganizingDraftRef.current = isOrganizingDraft;
  const rawVoiceTranscriptRef = useRef(rawVoiceTranscript);
  rawVoiceTranscriptRef.current = rawVoiceTranscript;

  const rebuildDraftFromSegments = (nextSegments: VoiceSegment[]) => {
    const titleParts = nextSegments
      .filter((s) => s.target === 'title')
      .map((s) => s.text.trim())
      .filter(Boolean);
    const contextParts = nextSegments
      .filter((s) => s.target === 'context')
      .map((s) => s.text.trim())
      .filter(Boolean);
    setDraftTitle(titleParts.join(' '));
    setDraftContext(contextParts.join(' '));
  };

  const pushUndoSnapshot = () => {
    const snapshot = {
      title: draftTitleRef.current,
      context: draftContextRef.current,
      segments: voiceSegmentsRef.current,
    };
    setSegmentUndoStack((prev) => [...prev.slice(-9), snapshot]);
    return snapshot;
  };

  const showCommandUndoBanner = (
    label: string,
    snapshot: { title: string; context: string; segments: VoiceSegment[] }
  ) => {
    setCommandUndoNotice({ label, snapshot });
    if (commandUndoTimerRef.current) {
      window.clearTimeout(commandUndoTimerRef.current);
    }
    commandUndoTimerRef.current = window.setTimeout(() => {
      setCommandUndoNotice(null);
    }, 4500);
  };

  const organizeDraftWithAi = async (silentWhenDisabled = false) => {
    const currentTitle = draftTitleRef.current.trim();
    const currentContext = draftContextRef.current.trim();
    const combined = [currentTitle, currentContext].filter(Boolean).join('\n');
    if (!combined || isOrganizingDraftRef.current) return;

    const currentConfig = byokConfigRef.current;
    if (!currentConfig.enabled || byokLockedRef.current) {
      if (!silentWhenDisabled) {
        showToast(
          byokLockedRef.current
            ? 'AI 金鑰已鎖定，請先解鎖後再進行智慧分析'
            : '請先設定並啟用 AI 金鑰',
          'error'
        );
      }
      return;
    }

    setIsOrganizingDraft(true);
    onClearAiNotice();
    try {
      const backup = {
        title: draftTitleRef.current,
        context: draftContextRef.current,
      };
      if (usedVoiceInDraftRef.current && !rawVoiceTranscriptRef.current) {
        const segmentTranscript = voiceSegmentsRef.current
          .map((s) => s.rawText.trim())
          .filter(Boolean)
          .join(' ');
        setRawVoiceTranscript(segmentTranscript || combined);
      }
      const parsed = await parseNoteWithByok(combined, currentConfig);
      if (parsed) {
        setProofreadBackup(backup);
        setDraftTitle(parsed.title);
        setDraftContext(parsed.contextNote);
        setAiDraftTags(parsed.tags);
        setHasAiOrganizedDraft(true);
        setVoiceSegments([]);
        if (!hasManualIconRef.current && parsed.icon) {
          setSelectedIcon(parsed.icon);
        }
        showToast('AI 已校正語音文字並整理標題與內文，請確認後新增', 'info');
      }
    } catch (err) {
      const reason = err instanceof Error ? err.message : '無法連線至 AI 模型';
      showToast(`AI 無法分析語音內容：${reason}`, 'error');
    } finally {
      setIsOrganizingDraft(false);
    }
  };

  const organizeDraftRef = useRef(organizeDraftWithAi);
  organizeDraftRef.current = organizeDraftWithAi;

  const voice = useVoiceInput({
    lang: 'zh-TW',
    continuous: true,
    maxAlternatives: 5,
    byokConfig,
    byokLocked,
    onSessionEnd: () => {
      if (
        parseModeRef.current === 'smart' &&
        usedVoiceInDraftRef.current &&
        byokConfigRef.current.enabled &&
        !byokLockedRef.current &&
        (draftTitleRef.current.trim() || draftContextRef.current.trim())
      ) {
        void organizeDraftRef.current(true);
      }
    },
    onFinalResult: (result: VoiceRecognitionResult) => {
      const normalizedCmd = result.text.replace(/[\s,，.。!！?？]/g, '');

      if (voiceCommandsEnabledRef.current) {
        if (['刪掉上一句', '刪除上一句', '撤銷上一句'].includes(normalizedCmd)) {
          const current = voiceSegmentsRef.current;
          if (current.length > 0) {
            const snap = pushUndoSnapshot();
            const nextSegments = current.slice(0, -1);
            setVoiceSegments(nextSegments);
            rebuildDraftFromSegments(nextSegments);
            showCommandUndoBanner('已依語音指令刪除上一句', snap);
          }
          return;
        }
        if (['全部重來', '清空全部', '清除全部'].includes(normalizedCmd)) {
          if (
            draftTitleRef.current.trim() ||
            draftContextRef.current.trim() ||
            voiceSegmentsRef.current.length > 0
          ) {
            const snap = pushUndoSnapshot();
            setVoiceSegments([]);
            setDraftTitle('');
            setDraftContext('');
            setRawVoiceTranscript(null);
            setHasAiOrganizedDraft(false);
            setAiDraftTags([]);
            setProofreadBackup(null);
            showCommandUndoBanner('已依語音指令清空草稿', snap);
          }
          return;
        }
        if (['停止錄音', '結束錄音'].includes(normalizedCmd)) {
          voice.stop();
          return;
        }
      }

      pushUndoSnapshot();
      setUsedVoiceInDraft(true);
      setHasAiOrganizedDraft(false);
      setAiDraftTags([]);
      setProofreadBackup(null);

      const { text: cleanText, replacements } = applyGlossary(
        result.text,
        glossaryRef.current
      );
      const target: 'title' | 'context' = !draftTitleRef.current.trim()
        ? 'title'
        : 'context';

      const newSegment: VoiceSegment = {
        id: crypto.randomUUID(),
        target,
        text: cleanText,
        rawText: result.text,
        alternatives: result.alternatives,
        replacements,
      };

      const nextSegments = [...voiceSegmentsRef.current, newSegment];
      setVoiceSegments(nextSegments);
      setRawVoiceTranscript(
        nextSegments
          .map((s) => s.rawText.trim())
          .filter(Boolean)
          .join(' ') || null
      );

      if (target === 'title') {
        setDraftTitle(cleanText);
      } else {
        setDraftContext((prev) => (prev.trim() ? `${prev.trimEnd()} ${cleanText}` : cleanText));
      }
    },
  });

  const rerecordVoice = useVoiceInput({
    lang: 'zh-TW',
    continuous: false,
    maxAlternatives: 5,
    byokConfig,
    byokLocked,
    onFinalResult: (result: VoiceRecognitionResult) => {
      const targetId = rerecordingIdRef.current;
      setRerecordingSegmentId(null);
      if (!targetId) return;

      pushUndoSnapshot();
      const { text: cleanText, replacements } = applyGlossary(
        result.text,
        glossaryRef.current
      );
      const nextSegments = voiceSegmentsRef.current.map((seg) =>
        seg.id === targetId
          ? {
              ...seg,
              text: cleanText,
              rawText: result.text,
              alternatives: result.alternatives,
              replacements,
            }
          : seg
      );
      setVoiceSegments(nextSegments);
      rebuildDraftFromSegments(nextSegments);
      setProofreadBackup(null);
    },
  });

  const handleSubmit = (e?: React.FormEvent) => {
    e?.preventDefault();
    const rawInput = [draftTitle.trim(), draftContext.trim()].filter(Boolean).join('\n');
    if (!rawInput) return;
    if (voice.isListening) {
      voice.stop();
    }
    const res = addTodo(rawInput, {
      icon: selectedIcon,
      mode: parseMode,
      respectManualIcon: hasManualIcon,
      isVoice: usedVoiceInDraft,
      title: hasAiOrganizedDraft ? draftTitle.trim() : undefined,
      contextNote: hasAiOrganizedDraft ? draftContext.trim() : undefined,
      tags: hasAiOrganizedDraft
        ? Array.from(new Set([...aiDraftTags, ...liveDraftHashtags]))
        : undefined,
      transcript: rawVoiceTranscript ?? undefined,
      skipAi: hasAiOrganizedDraft,
      byokConfig,
      onFallbackNotice: (notice) => showToast(notice, 'error'),
    });
    if (res.ok) {
      setDraftTitle('');
      setDraftContext('');
      setVoiceSegments([]);
      setSegmentUndoStack([]);
      setRawVoiceTranscript(null);
      setHasAiOrganizedDraft(false);
      setAiDraftTags([]);
      setProofreadBackup(null);
      setCommandUndoNotice(null);
      lastAutoSkeletonRef.current = '';
      setTemplatePrompt(null);
      setUsedVoiceInDraft(false);
      setSelectedIcon('sticky-note');
      setHasManualIcon(false);
      if (res.fallbackNotice) {
        showToast(res.fallbackNotice, 'error');
      } else {
        onClearAiNotice();
      }
    }
  };

  const handleSelectAlternative = (segmentId: string, nextRawText: string) => {
    pushUndoSnapshot();
    const { text: cleanText, replacements } = applyGlossary(nextRawText, glossary);
    const nextSegments = voiceSegments.map((seg) =>
      seg.id === segmentId
        ? { ...seg, text: cleanText, rawText: nextRawText, replacements }
        : seg
    );
    setVoiceSegments(nextSegments);
    rebuildDraftFromSegments(nextSegments);
    setProofreadBackup(null);
  };

  const handleEditSegmentText = (segmentId: string, nextText: string) => {
    pushUndoSnapshot();
    const nextSegments = voiceSegments.map((seg) =>
      seg.id === segmentId ? { ...seg, text: nextText, replacements: [] } : seg
    );
    setVoiceSegments(nextSegments);
    rebuildDraftFromSegments(nextSegments);
    setProofreadBackup(null);
  };

  const handleRevertSegmentGlossary = (segmentId: string) => {
    pushUndoSnapshot();
    const nextSegments = voiceSegments.map((seg) =>
      seg.id === segmentId ? { ...seg, text: seg.rawText, replacements: [] } : seg
    );
    setVoiceSegments(nextSegments);
    rebuildDraftFromSegments(nextSegments);
  };

  const handleRerecordSegment = (segmentId: string) => {
    if (rerecordVoice.isListening && rerecordingSegmentId === segmentId) {
      rerecordVoice.stop();
      setRerecordingSegmentId(null);
      return;
    }
    if (voice.isListening) {
      voice.stop();
    }
    if (rerecordVoice.isListening) {
      rerecordVoice.stop();
    }
    setRerecordingSegmentId(segmentId);
    rerecordVoice.start();
  };

  const handleDeleteSegment = (segmentId: string) => {
    pushUndoSnapshot();
    const nextSegments = voiceSegments.filter((seg) => seg.id !== segmentId);
    setVoiceSegments(nextSegments);
    rebuildDraftFromSegments(nextSegments);
    setProofreadBackup(null);
  };

  const handleUndoSegment = () => {
    const last = segmentUndoStack[segmentUndoStack.length - 1];
    if (!last) return;
    setSegmentUndoStack((prev) => prev.slice(0, -1));
    setVoiceSegments(last.segments);
    setDraftTitle(last.title);
    setDraftContext(last.context);
    setProofreadBackup(null);
  };

  const handleApplyCommandUndo = () => {
    if (!commandUndoNotice) return;
    const { snapshot } = commandUndoNotice;
    setVoiceSegments(snapshot.segments);
    setDraftTitle(snapshot.title);
    setDraftContext(snapshot.context);
    setCommandUndoNotice(null);
    if (commandUndoTimerRef.current) {
      window.clearTimeout(commandUndoTimerRef.current);
    }
  };

  const handleProofreadDraft = async () => {
    if (isProofreading || !byokConfig.enabled || byokLocked) return;
    if (!draftTitle.trim() && !draftContext.trim()) return;
    setIsProofreading(true);
    onClearAiNotice();
    try {
      const backup = { title: draftTitle, context: draftContext };
      if (usedVoiceInDraft && !rawVoiceTranscript) {
        const segmentTranscript = voiceSegments
          .map((s) => s.rawText.trim())
          .filter(Boolean)
          .join(' ');
        setRawVoiceTranscript(
          segmentTranscript || [draftTitle.trim(), draftContext.trim()].filter(Boolean).join('\n')
        );
      }
      const corrected = await proofreadTranscriptWithByok(
        { title: draftTitle, contextNote: draftContext },
        byokConfig
      );
      setProofreadBackup(backup);
      setDraftTitle(corrected.title);
      setDraftContext(corrected.contextNote);
      setHasAiOrganizedDraft(true);
    } catch (err) {
      showToast(
        err instanceof Error ? `AI 錯字校對失敗：${err.message}` : 'AI 錯字校對失敗，請檢查金鑰設定或稍後再試。',
        'error'
      );
    } finally {
      setIsProofreading(false);
    }
  };

  const handleRevertProofread = () => {
    if (!proofreadBackup) return;
    setDraftTitle(proofreadBackup.title);
    setDraftContext(proofreadBackup.context);
    setProofreadBackup(null);
    setHasAiOrganizedDraft(false);
    setAiDraftTags([]);
  };

  const syncDraftContextWithIcon = (icon: NoteIconId) => {
    const config = getIconFieldConfig(icon);
    const hasTemplate = config.enabled && config.fields.length > 0;
    const nextSkeleton = hasTemplate ? buildFieldSkeleton(config.fields) : '';

    // 僅在備註欄空白，或仍為上一個尚未編輯的自動範本時，才直接替換或清空
    const isUntouched =
      !draftContext.trim() || draftContext === lastAutoSkeletonRef.current;

    if (isUntouched) {
      setDraftContext(nextSkeleton);
      lastAutoSkeletonRef.current = nextSkeleton;
      setTemplatePrompt(null);
    } else if (hasTemplate && draftContext !== nextSkeleton) {
      setTemplatePrompt({
        icon,
        label: getNoteIconMeta(icon).label,
        skeleton: nextSkeleton,
      });
    } else {
      setTemplatePrompt(null);
    }
  };

  const handleSelectIcon = (icon: NoteIconId) => {
    setSelectedIcon(icon);
    setHasManualIcon(true);
    syncDraftContextWithIcon(icon);
  };

  const handleAppendTemplate = () => {
    if (!templatePrompt) return;
    setDraftContext((prev) =>
      prev.trim()
        ? `${prev.trimEnd()}\n${templatePrompt.skeleton}`
        : templatePrompt.skeleton
    );
    lastAutoSkeletonRef.current = '';
    setTemplatePrompt(null);
    contextInputRef.current?.focus();
  };

  const handleReplaceTemplate = () => {
    if (!templatePrompt) return;
    setDraftContext(templatePrompt.skeleton);
    lastAutoSkeletonRef.current = templatePrompt.skeleton;
    setTemplatePrompt(null);
    contextInputRef.current?.focus();
  };

  const syncTemplateAfterModalUpdate = () => {
    if (
      hasManualIcon ||
      (lastAutoSkeletonRef.current !== '' &&
        draftContext === lastAutoSkeletonRef.current)
    ) {
      syncDraftContextWithIcon(selectedIcon);
    }
  };

  return {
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
    canUndoSegment: segmentUndoStack.length > 0,
    rerecordingSegmentId,
    voiceCommandsEnabled,
    setVoiceCommandsEnabled,
    commandUndoNotice,
    isProofreading,
    isOrganizingDraft,
    rawVoiceTranscript,
    hasAiOrganizedDraft,
    hasProofreadBackup: Boolean(proofreadBackup),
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
    syncTemplateAfterModalUpdate,
  };
}
