import React, { useMemo, useState } from 'react';
import { Check, Pin, Plus, Search, StickyNote, Trash2 } from 'lucide-react';
import { NOTE_TONE_LABELS, NoteColorTone, NoteMode, SmartNote } from '../types';

interface EntriesViewProps {
  notes: SmartNote[];
  onCreateEntry: (title: string, content: string, mode: NoteMode, checklist: string[]) => Promise<void>;
  onUpdateNote: (
    id: string,
    patch: Partial<
      Pick<SmartNote, 'title' | 'content' | 'mode' | 'colorTone' | 'posX' | 'posY' | 'pinned' | 'completed' | 'checklist'>
    >,
  ) => Promise<void>;
  onDeleteNote: (id: string) => Promise<void>;
}

const TONE_DOT: Record<NoteColorTone, string> = {
  sun: '#EAB308',
  mint: '#10B981',
  sky: '#3B82F6',
  rose: '#EC4899',
  sand: '#A8A29E',
};

export const EntriesView: React.FC<EntriesViewProps> = ({
  notes,
  onCreateEntry,
  onUpdateNote,
  onDeleteNote,
}) => {
  const [filterMode, setFilterMode] = useState<'all' | NoteMode>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [composerOpen, setComposerOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [content, setContent] = useState('');
  const [mode, setMode] = useState<NoteMode>('entry');
  const [itemsText, setItemsText] = useState('');

  const filteredNotes = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return notes.filter((n) => {
      if (filterMode !== 'all' && n.mode !== filterMode) return false;
      if (!q) return true;
      return (
        n.title.toLowerCase().includes(q) ||
        n.content.toLowerCase().includes(q) ||
        n.checklist.some((item) => item.toLowerCase().includes(q))
      );
    });
  }, [notes, filterMode, searchQuery]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!title.trim() && !content.trim() && !itemsText.trim()) return;
    const checklist = itemsText
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .slice(0, 15);
    await onCreateEntry(title.trim() || '日常备忘条目', content.trim(), mode, checklist);
    setTitle('');
    setContent('');
    setItemsText('');
    setComposerOpen(false);
  };

  return (
    <div className="space-y-6">
      {/* Toolbar: Filter Tabs + Search + Add */}
      <section
        className="rounded-2xl p-5 flex flex-col md:flex-row md:items-center md:justify-between gap-4"
        style={{
          backgroundColor: 'var(--bg-surface)',
          border: '1px solid var(--border-subtle)',
        }}
      >
        <div
          className="flex items-center gap-1 p-1 rounded-xl self-start"
          style={{ backgroundColor: 'var(--bg-surface-muted)' }}
        >
          {[
            { id: 'all' as const, label: `全部 (${notes.length})` },
            { id: 'entry' as const, label: `条目清单 (${notes.filter((n) => n.mode === 'entry').length})` },
            { id: 'sticky' as const, label: `已贴桌面 (${notes.filter((n) => n.mode === 'sticky').length})` },
          ].map((tab) => {
            const active = filterMode === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setFilterMode(tab.id)}
                className="px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap cursor-pointer transition-colors"
                style={{
                  backgroundColor: active ? 'var(--bg-surface)' : 'transparent',
                  color: active ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                {tab.label}
              </button>
            );
          })}
        </div>

        <div className="flex items-center gap-2.5 flex-1 md:flex-initial">
          <div className="relative flex-1 md:w-64">
            <Search
              className="w-4 h-4 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none"
              style={{ color: 'var(--text-muted)' }}
            />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="搜索语音转写与条目..."
              className="w-full pl-9 pr-3.5 py-2 rounded-xl text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
          </div>

          <button
            type="button"
            onClick={() => setComposerOpen((v) => !v)}
            className="px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
            style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
          >
            <Plus className="w-3.5 h-3.5" />
            新建条目
          </button>
        </div>
      </section>

      {/* Inline Entry Composer */}
      {composerOpen && (
        <form
          onSubmit={handleSubmit}
          className="rounded-2xl p-5 space-y-4 animate-spring-enter"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-strong)',
          }}
        >
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="标题（如：周末购物与家务）"
              maxLength={120}
              className="px-3.5 py-2.5 rounded-xl text-sm outline-none"
              style={{
                backgroundColor: 'var(--bg-canvas)',
                border: '1px solid var(--border-subtle)',
                color: 'var(--text-primary)',
              }}
            />
            <div
              className="flex items-center gap-1 p-1 rounded-xl"
              style={{ backgroundColor: 'var(--bg-surface-muted)' }}
            >
              <button
                type="button"
                onClick={() => setMode('entry')}
                className="flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: mode === 'entry' ? 'var(--bg-surface)' : 'transparent',
                  color: mode === 'entry' ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                保存为列表条目
              </button>
              <button
                type="button"
                onClick={() => setMode('sticky')}
                className="flex-1 py-1.5 rounded-lg text-xs font-medium cursor-pointer"
                style={{
                  backgroundColor: mode === 'sticky' ? 'var(--bg-surface)' : 'transparent',
                  color: mode === 'sticky' ? 'var(--text-primary)' : 'var(--text-secondary)',
                }}
              >
                直接贴在桌面
              </button>
            </div>
          </div>

          <textarea
            rows={2}
            value={content}
            onChange={(e) => setContent(e.target.value)}
            placeholder="记录内容..."
            maxLength={2000}
            className="w-full px-3.5 py-2.5 rounded-xl text-sm outline-none resize-none"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />

          <textarea
            rows={3}
            value={itemsText}
            onChange={(e) => setItemsText(e.target.value)}
            placeholder="可选子条目（每行一条，最多 15 条）"
            className="w-full px-3.5 py-2.5 rounded-xl text-sm outline-none resize-none"
            style={{
              backgroundColor: 'var(--bg-canvas)',
              border: '1px solid var(--border-subtle)',
              color: 'var(--text-primary)',
            }}
          />

          <div className="flex justify-end gap-2">
            <button
              type="button"
              onClick={() => setComposerOpen(false)}
              className="px-4 py-2 rounded-xl text-xs font-medium cursor-pointer"
              style={{ color: 'var(--text-secondary)' }}
            >
              取消
            </button>
            <button
              type="submit"
              className="px-4 py-2 rounded-xl text-xs font-medium cursor-pointer"
              style={{ backgroundColor: 'var(--accent)', color: 'var(--accent-text)' }}
            >
              保存
            </button>
          </div>
        </form>
      )}

      {/* Entries List */}
      {filteredNotes.length === 0 ? (
        <div
          className="rounded-2xl p-12 text-center space-y-2"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          <p className="text-base font-medium" style={{ color: 'var(--text-primary)' }}>
            没有匹配的便签或条目
          </p>
          <p className="text-sm" style={{ color: 'var(--text-secondary)' }}>
            点击灵动球进行日常会话，语音文字将自动整理为桌面便签或清单条目。
          </p>
        </div>
      ) : (
        <div
          className="rounded-2xl divide-y overflow-hidden"
          style={{
            backgroundColor: 'var(--bg-surface)',
            border: '1px solid var(--border-subtle)',
          }}
        >
          {filteredNotes.map((note) => (
            <article
              key={note.id}
              className="p-5 flex flex-col sm:flex-row sm:items-start justify-between gap-4 animate-spring-enter"
              style={{
                borderColor: 'var(--border-subtle)',
                opacity: note.completed ? 0.6 : 1,
              }}
            >
              <div className="flex items-start gap-3.5 min-w-0 flex-1">
                <button
                  type="button"
                  aria-label={note.completed ? '标记未完成' : '标记已完成'}
                  onClick={() => void onUpdateNote(note.id, { completed: !note.completed })}
                  className="mt-0.5 w-6 h-6 rounded-lg flex items-center justify-center shrink-0 cursor-pointer transition-colors"
                  style={{
                    backgroundColor: note.completed ? 'var(--accent)' : 'transparent',
                    border: note.completed ? '1px solid var(--accent)' : '1.5px solid var(--border-strong)',
                    color: 'var(--accent-text)',
                  }}
                >
                  {note.completed && <Check className="w-3.5 h-3.5" />}
                </button>

                <div className="space-y-1.5 min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs" style={{ color: 'var(--text-muted)' }}>
                    <span
                      className="inline-block w-2 h-2 rounded-full"
                      style={{ backgroundColor: TONE_DOT[note.colorTone] }}
                    />
                    <span>{note.mode === 'sticky' ? '桌面便签' : '条目记录'}</span>
                    <span aria-hidden="true">·</span>
                    <span>{NOTE_TONE_LABELS[note.colorTone]}</span>
                    <span aria-hidden="true">·</span>
                    <span className="font-mono-tabular">
                      {new Date(note.updatedAtMs).toLocaleDateString('zh-CN')}
                    </span>
                  </div>

                  <h3
                    className={`text-base font-semibold ${note.completed ? 'line-through' : ''}`}
                    style={{ color: 'var(--text-primary)' }}
                  >
                    {note.title}
                  </h3>

                  {note.content && (
                    <p className="text-sm leading-relaxed whitespace-pre-wrap" style={{ color: 'var(--text-secondary)' }}>
                      {note.content}
                    </p>
                  )}

                  {note.checklist.length > 0 && (
                    <ul className="pt-1 space-y-1.5">
                      {note.checklist.map((item, i) => (
                        <li key={i} className="text-xs flex items-center gap-2" style={{ color: 'var(--text-secondary)' }}>
                          <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ backgroundColor: 'var(--accent)' }} />
                          <span>{item}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0 self-end sm:self-start">
                <button
                  type="button"
                  onClick={() =>
                    void onUpdateNote(note.id, {
                      mode: note.mode === 'sticky' ? 'entry' : 'sticky',
                      pinned: note.mode !== 'sticky',
                    })
                  }
                  className="px-3 py-1.5 rounded-xl text-xs font-medium flex items-center gap-1.5 cursor-pointer whitespace-nowrap"
                  style={{
                    backgroundColor: 'var(--bg-surface-muted)',
                    color: 'var(--text-primary)',
                  }}
                >
                  {note.mode === 'sticky' ? (
                    <>
                      <StickyNote className="w-3.5 h-3.5" />
                      收为条目
                    </>
                  ) : (
                    <>
                      <Pin className="w-3.5 h-3.5" />
                      贴到桌面
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void onDeleteNote(note.id)}
                  aria-label="删除条目"
                  className="p-2 rounded-xl cursor-pointer hover:opacity-75"
                  style={{ color: 'var(--text-muted)' }}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            </article>
          ))}
        </div>
      )}
    </div>
  );
};
