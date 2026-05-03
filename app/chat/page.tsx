'use client';

import { useState, useEffect, useRef, useCallback, Suspense } from 'react';
import { useSearchParams, useRouter } from 'next/navigation';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  Send, Loader2, BookOpen, Plus, Trash2, Sparkles, FileText,
  List, Lightbulb, FlaskConical, HelpCircle, Footprints, GraduationCap,
  AlertCircle,
} from 'lucide-react';

interface Subject {
  id: string;
  name: string;
  fileCount: number;
  chunkCount: number;
  status: 'idle' | 'training' | 'ready' | 'error';
}

interface Message {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  sources?: string[];
  timestamp: number;
}

type Mode = 'general' | 'summarize' | 'explain' | 'solve' | 'quiz' | 'steps';

const MODES: { value: Mode; label: string; icon: React.ReactNode; desc: string }[] = [
  { value: 'general',   label: 'Q&A',          icon: <Sparkles className="w-3.5 h-3.5" />,      desc: 'Ask anything' },
  { value: 'summarize', label: 'Summarize',     icon: <List className="w-3.5 h-3.5" />,          desc: 'Get a summary' },
  { value: 'explain',   label: 'Explain',       icon: <Lightbulb className="w-3.5 h-3.5" />,     desc: 'Simple explanation' },
  { value: 'solve',     label: 'Solve',         icon: <FlaskConical className="w-3.5 h-3.5" />,  desc: 'Solve problems' },
  { value: 'quiz',      label: 'Quiz Me',       icon: <HelpCircle className="w-3.5 h-3.5" />,    desc: 'Generate quiz' },
  { value: 'steps',     label: 'Step-by-Step',  icon: <Footprints className="w-3.5 h-3.5" />,    desc: 'Detailed steps' },
];

const HISTORY_KEY = 'studyai-chat-history';

function loadHistory(subjectId: string): Message[] {
  try {
    const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}');
    return all[subjectId] ?? [];
  } catch { return []; }
}

function saveHistory(subjectId: string, messages: Message[]) {
  try {
    const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}');
    all[subjectId] = messages.slice(-60);
    localStorage.setItem(HISTORY_KEY, JSON.stringify(all));
  } catch { /* localStorage unavailable */ }
}

function nanoid() {
  return Math.random().toString(36).slice(2, 10);
}

function TypingIndicator() {
  return (
    <div className="flex items-center gap-1 px-4 py-3">
      {[0, 1, 2].map((i) => (
        <span
          key={i}
          className="typing-dot w-2 h-2 bg-gray-400 rounded-full"
          style={{ animationDelay: `${i * 0.2}s` }}
        />
      ))}
    </div>
  );
}

function ChatPageInner() {
  const searchParams = useSearchParams();
  const router = useRouter();
  const initialSubjectId = searchParams.get('subject') ?? '';

  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [activeSubjectId, setActiveSubjectId] = useState(initialSubjectId);
  const [messages, setMessages] = useState<Message[]>([]);
  const [input, setInput] = useState('');
  const [mode, setMode] = useState<Mode>('general');
  const [isStreaming, setIsStreaming] = useState(false);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [subjectsError, setSubjectsError] = useState('');

  const messagesEndRef = useRef<HTMLDivElement>(null);
  const textareaRef = useRef<HTMLTextAreaElement>(null);
  const abortRef = useRef<AbortController | null>(null);

  const activeSubject = subjects.find((s) => s.id === activeSubjectId) ?? null;

  // Fetch subjects
  const fetchSubjects = useCallback(async () => {
    setSubjectsError('');
    try {
      const res = await fetch('/api/subjects', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? `Could not load knowledge bases (${res.status})`);
      setSubjects(Array.isArray(data) ? data.filter((s: Subject) => s.status === 'ready') : []);
    } catch (err: unknown) {
      setSubjects([]);
      setSubjectsError(err instanceof Error ? err.message : String(err));
    } finally {
      setLoadingSubjects(false);
    }
  }, []);

  useEffect(() => { fetchSubjects(); }, [fetchSubjects]);

  useEffect(() => {
    const refreshSubjects = () => { void fetchSubjects(); };
    window.addEventListener('focus', refreshSubjects);
    document.addEventListener('visibilitychange', refreshSubjects);
    return () => {
      window.removeEventListener('focus', refreshSubjects);
      document.removeEventListener('visibilitychange', refreshSubjects);
    };
  }, [fetchSubjects]);

  // Load history when subject changes
  useEffect(() => {
    if (activeSubjectId) {
      setMessages(loadHistory(activeSubjectId));
    } else {
      setMessages([]);
    }
  }, [activeSubjectId]);

  // Save history when messages change
  useEffect(() => {
    if (activeSubjectId && messages.length > 0) {
      saveHistory(activeSubjectId, messages);
    }
  }, [messages, activeSubjectId]);

  // Scroll to bottom
  useEffect(() => {
    messagesEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  // Auto-resize textarea
  useEffect(() => {
    const ta = textareaRef.current;
    if (!ta) return;
    ta.style.height = 'auto';
    ta.style.height = Math.min(ta.scrollHeight, 140) + 'px';
  }, [input]);

  const selectSubject = (id: string) => {
    setActiveSubjectId(id);
    router.replace(`/chat?subject=${id}`, { scroll: false });
  };

  const clearHistory = () => {
    if (!activeSubjectId) return;
    if (!confirm('Clear conversation history?')) return;
    setMessages([]);
    try {
      const all = JSON.parse(localStorage.getItem(HISTORY_KEY) ?? '{}');
      delete all[activeSubjectId];
      localStorage.setItem(HISTORY_KEY, JSON.stringify(all));
    } catch { /* ignore */ }
  };

  const sendMessage = async (overrideInput?: string) => {
    const text = (overrideInput ?? input).trim();
    if (!text || !activeSubjectId || isStreaming) return;

    setInput('');
    const userMsg: Message = { id: nanoid(), role: 'user', content: text, timestamp: Date.now() };
    const assistantId = nanoid();

    setMessages((prev) => [
      ...prev,
      userMsg,
      { id: assistantId, role: 'assistant', content: '', timestamp: Date.now() },
    ]);
    setIsStreaming(true);

    abortRef.current = new AbortController();

    try {
      const historyForApi = messages.slice(-8).map((m) => ({ role: m.role, content: m.content }));
      const res = await fetch('/api/chat', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ message: text, subjectId: activeSubjectId, mode, history: historyForApi }),
        signal: abortRef.current.signal,
      });

      if (!res.ok || !res.body) {
        throw new Error(await res.text());
      }

      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buffer = '';
      let accContent = '';
      let sources: string[] = [];

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        buffer += decoder.decode(value, { stream: true });
        const lines = buffer.split('\n');
        buffer = lines.pop() ?? '';

        for (const line of lines) {
          if (!line.startsWith('data: ')) continue;
          const raw = line.slice(6).trim();
          if (raw === '[DONE]') break;
          try {
            const data = JSON.parse(raw);
            if (data.content) {
              accContent += data.content;
              setMessages((prev) =>
                prev.map((m) => m.id === assistantId ? { ...m, content: accContent } : m)
              );
            }
            if (data.sources) sources = data.sources;
          } catch { /* partial chunk */ }
        }
      }

      // Finalize with sources
      setMessages((prev) =>
        prev.map((m) => m.id === assistantId ? { ...m, content: accContent, sources } : m)
      );
    } catch (err: unknown) {
      if ((err as Error).name === 'AbortError') return;
      setMessages((prev) =>
        prev.map((m) =>
          m.id === assistantId
            ? { ...m, content: 'Sorry, something went wrong. Please try again.' }
            : m
        )
      );
    } finally {
      setIsStreaming(false);
      abortRef.current = null;
    }
  };

  const handleKeyDown = (e: React.KeyboardEvent<HTMLTextAreaElement>) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      sendMessage();
    }
  };

  const QUICK_PROMPTS: Record<Mode, string[]> = {
    general: ['What are the main topics covered?', 'Explain the key concepts', 'What should I focus on for the exam?'],
    summarize: ['Summarize all the uploaded material', 'Give me the key points as bullet points', 'Summarize the most important concepts'],
    explain: ['Explain the hardest concept in simple terms', 'Break down the main idea for a beginner', 'Use an analogy to explain the topic'],
    solve: ['Show me a worked example problem', 'Solve a typical exam question step by step', 'Walk me through the solution method'],
    quiz: ['Generate a 5-question multiple choice quiz', 'Give me true/false questions with answers', 'Create a short answer quiz from the material'],
    steps: ['Explain the process step by step', 'Walk me through this topic from start to finish', 'Break down the method into clear steps'],
  };

  return (
    <div className="flex h-[calc(100vh-56px)]">
      {/* === Sidebar === */}
      <aside className="w-64 bg-white border-r border-gray-100 flex flex-col shrink-0">
        <div className="p-4 border-b border-gray-100">
          <h2 className="text-xs font-semibold text-gray-400 uppercase tracking-wider">Knowledge Bases</h2>
        </div>

        <div className="flex-1 overflow-y-auto p-2">
          {loadingSubjects ? (
            <div className="flex items-center justify-center py-8 text-gray-400">
              <Loader2 className="w-4 h-4 animate-spin" />
            </div>
          ) : subjectsError ? (
            <div className="py-6 px-3 text-xs text-red-600">
              <AlertCircle className="w-5 h-5 mx-auto mb-2 text-red-400" />
              <p className="font-medium text-center">Knowledge bases unavailable</p>
              <p className="mt-1 text-center break-words">{subjectsError}</p>
            </div>
          ) : subjects.length === 0 ? (
            <div className="text-center py-8 px-4">
              <BookOpen className="w-8 h-8 text-gray-200 mx-auto mb-2" />
              <p className="text-xs text-gray-400">No trained subjects yet.</p>
              <button
                onClick={() => router.push('/train')}
                className="mt-3 text-xs text-indigo-600 hover:underline font-medium"
              >
                Train your first model →
              </button>
            </div>
          ) : (
            subjects.map((s) => (
              <button
                key={s.id}
                onClick={() => selectSubject(s.id)}
                className={`w-full text-left px-3 py-2.5 rounded-xl text-sm mb-1 transition-colors ${
                  s.id === activeSubjectId
                    ? 'bg-indigo-50 text-indigo-700 font-medium'
                    : 'text-gray-600 hover:bg-gray-50'
                }`}
              >
                <div className="truncate font-medium">{s.name}</div>
                <div className="text-xs text-gray-400 mt-0.5">{s.fileCount} file{s.fileCount !== 1 ? 's' : ''} · {s.chunkCount.toLocaleString()} chunks</div>
              </button>
            ))
          )}
        </div>

        <div className="p-3 border-t border-gray-100">
          <button
            onClick={() => router.push('/train')}
            className="w-full flex items-center gap-2 px-3 py-2 text-xs font-medium text-indigo-600 hover:bg-indigo-50 rounded-lg transition-colors"
          >
            <Plus className="w-3.5 h-3.5" /> Add Knowledge Base
          </button>
        </div>
      </aside>

      {/* === Main chat area === */}
      <main className="flex-1 flex flex-col min-w-0">
        {!activeSubject ? (
          /* Empty state */
          <div className="flex-1 flex flex-col items-center justify-center text-center px-4">
            <div className="w-16 h-16 bg-indigo-50 rounded-2xl flex items-center justify-center mb-4">
              <GraduationCap className="w-8 h-8 text-indigo-400" />
            </div>
            <h2 className="text-lg font-semibold text-gray-700 mb-1">
              {subjectsError ? 'Knowledge Bases Unavailable' : 'Select a Knowledge Base'}
            </h2>
            <p className="text-sm text-gray-400 max-w-xs">
              {subjectsError || 'Choose a trained subject from the sidebar to start chatting with your AI study assistant.'}
            </p>
            {!subjectsError && subjects.length === 0 && (
              <button
                onClick={() => router.push('/train')}
                className="mt-5 px-5 py-2.5 bg-indigo-600 text-white text-sm font-semibold rounded-xl hover:bg-indigo-700 transition-colors"
              >
                Train Your First Model
              </button>
            )}
          </div>
        ) : (
          <>
            {/* Chat header */}
            <div className="bg-white border-b border-gray-100 px-4 py-3">
              <div className="flex items-center justify-between mb-3">
                <div>
                  <h2 className="font-semibold text-gray-900">{activeSubject.name}</h2>
                  <p className="text-xs text-gray-400">{activeSubject.fileCount} file{activeSubject.fileCount !== 1 ? 's' : ''} · {activeSubject.chunkCount.toLocaleString()} knowledge chunks</p>
                </div>
                <button
                  onClick={clearHistory}
                  className="flex items-center gap-1 text-xs text-gray-400 hover:text-red-500 hover:bg-red-50 px-2 py-1 rounded-lg transition-colors"
                  title="Clear history"
                >
                  <Trash2 className="w-3.5 h-3.5" /> Clear
                </button>
              </div>

              {/* Mode selector */}
              <div className="flex gap-1 overflow-x-auto pb-0.5 scrollbar-hide">
                {MODES.map(({ value, label, icon }) => (
                  <button
                    key={value}
                    onClick={() => setMode(value)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium whitespace-nowrap transition-colors shrink-0 ${
                      mode === value
                        ? 'bg-indigo-600 text-white'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200'
                    }`}
                  >
                    {icon} {label}
                  </button>
                ))}
              </div>
            </div>

            {/* Messages */}
            <div className="flex-1 overflow-y-auto px-4 py-4 space-y-4">
              {messages.length === 0 && (
                <div className="py-6">
                  <div className="text-center mb-6">
                    <p className="text-sm text-gray-400">
                      {MODES.find(m => m.value === mode)?.desc} — ask a question or pick a prompt below.
                    </p>
                  </div>
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 max-w-2xl mx-auto">
                    {QUICK_PROMPTS[mode].map((prompt) => (
                      <button
                        key={prompt}
                        onClick={() => sendMessage(prompt)}
                        className="text-left p-3 bg-white border border-gray-200 rounded-xl text-xs text-gray-600 hover:border-indigo-300 hover:bg-indigo-50 hover:text-indigo-700 transition-colors"
                      >
                        {prompt}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {messages.map((msg) => (
                <div
                  key={msg.id}
                  className={`flex ${msg.role === 'user' ? 'justify-end' : 'justify-start'} animate-slide-up`}
                >
                  {msg.role === 'assistant' && (
                    <div className="w-7 h-7 bg-indigo-600 rounded-full flex items-center justify-center mr-2 mt-1 shrink-0">
                      <GraduationCap className="w-4 h-4 text-white" />
                    </div>
                  )}
                  <div className={`max-w-[75%] ${msg.role === 'user' ? 'max-w-[60%]' : 'max-w-[80%]'}`}>
                    <div
                      className={`rounded-2xl px-4 py-3 text-sm ${
                        msg.role === 'user'
                          ? 'bg-indigo-600 text-white rounded-br-sm'
                          : 'bg-white border border-gray-100 shadow-sm text-gray-800 rounded-bl-sm'
                      }`}
                    >
                      {msg.role === 'user' ? (
                        <p className="whitespace-pre-wrap">{msg.content}</p>
                      ) : msg.content ? (
                        <div className="chat-prose">
                          <ReactMarkdown remarkPlugins={[remarkGfm]}>{msg.content}</ReactMarkdown>
                        </div>
                      ) : (
                        <TypingIndicator />
                      )}
                    </div>

                    {/* Sources */}
                    {msg.role === 'assistant' && msg.sources && msg.sources.length > 0 && (
                      <div className="mt-1.5 flex flex-wrap gap-1">
                        {msg.sources.map((src) => (
                          <span
                            key={src}
                            className="inline-flex items-center gap-1 text-xs text-gray-400 bg-gray-50 border border-gray-100 px-2 py-0.5 rounded-full"
                          >
                            <FileText className="w-2.5 h-2.5" /> {src}
                          </span>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              ))}
              <div ref={messagesEndRef} />
            </div>

            {/* Input area */}
            <div className="bg-white border-t border-gray-100 p-4">
              <div className="flex items-end gap-3 bg-gray-50 border border-gray-200 rounded-2xl px-4 py-3 focus-within:border-indigo-400 focus-within:ring-2 focus-within:ring-indigo-100 transition-all">
                <textarea
                  ref={textareaRef}
                  value={input}
                  onChange={(e) => setInput(e.target.value)}
                  onKeyDown={handleKeyDown}
                  placeholder={`Ask about ${activeSubject.name}… (Shift+Enter for new line)`}
                  rows={1}
                  disabled={isStreaming}
                  className="flex-1 bg-transparent text-sm text-gray-800 placeholder-gray-400 resize-none outline-none min-h-[24px] max-h-[140px] disabled:opacity-60"
                />
                <button
                  onClick={() => sendMessage()}
                  disabled={!input.trim() || isStreaming}
                  className="w-8 h-8 bg-indigo-600 rounded-xl flex items-center justify-center text-white hover:bg-indigo-700 transition-colors disabled:opacity-40 disabled:cursor-not-allowed shrink-0"
                >
                  {isStreaming
                    ? <Loader2 className="w-4 h-4 animate-spin" />
                    : <Send className="w-4 h-4" />}
                </button>
              </div>
              <p className="text-center text-xs text-gray-300 mt-2">
                AI answers are based on your uploaded files · Always verify important information
              </p>
            </div>
          </>
        )}
      </main>
    </div>
  );
}

// Suspense wrapper required for useSearchParams in Next.js App Router
export default function ChatPage() {
  return (
    <Suspense fallback={<div className="flex h-[calc(100vh-56px)] items-center justify-center text-gray-400"><Loader2 className="w-6 h-6 animate-spin" /></div>}>
      <ChatPageInner />
    </Suspense>
  );
}
