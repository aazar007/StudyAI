'use client';

import { useState, useEffect, useRef, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Upload, FileText, Loader2, CheckCircle2, AlertCircle,
  Trash2, MessageSquare, BookOpen, ChevronDown, Plus, X,
} from 'lucide-react';
import { formatUploadLimit, getUploadTooLargeMessage, MAX_DIRECT_UPLOAD_BYTES } from '@/lib/uploadLimits';

interface Subject {
  id: string;
  name: string;
  description?: string;
  fileCount: number;
  chunkCount: number;
  status: 'idle' | 'training' | 'ready' | 'error';
  createdAt: string;
}

type TrainStatus = 'idle' | 'uploading' | 'parsing' | 'chunking' | 'embedding' | 'storing' | 'done' | 'error';
type ExtractedPage = { text: string; pageNumber: number };

const ACCEPTED_TYPES = '.pdf,.docx,.txt,.pptx,.jpg,.jpeg,.png,.webp';
const ACCEPTED_MIME = ['application/pdf', 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'text/plain', 'image/jpeg', 'image/png', 'image/webp'];

function formatBytes(bytes: number) {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function getTrainingErrorMessage(err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  if (message.includes('FUNCTION_PAYLOAD_TOO_LARGE') || message.includes('Request Entity Too Large')) {
    return getUploadTooLargeMessage();
  }
  return message.replace(/^Error:\s*/, '');
}

function isPptxFile(file: File) {
  return file.name.toLowerCase().endsWith('.pptx') || file.type.includes('presentationml');
}

function getUtf8ByteLength(value: string) {
  return new TextEncoder().encode(value).length;
}

async function extractPptxPages(file: File): Promise<ExtractedPage[]> {
  const JSZip = (await import('jszip')).default;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const parser = new DOMParser();

  const slideFiles = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/.test(name))
    .sort((a, b) => {
      const getSlideNumber = (name: string) => Number(name.match(/slide(\d+)/)?.[1] ?? 0);
      return getSlideNumber(a) - getSlideNumber(b);
    });

  const pages: ExtractedPage[] = [];
  for (let i = 0; i < slideFiles.length; i++) {
    const entry = zip.file(slideFiles[i]);
    if (!entry) continue;

    const xml = await entry.async('text');
    const doc = parser.parseFromString(xml, 'application/xml');
    const textParts = Array.from(doc.getElementsByTagNameNS('*', 't'))
      .map((node) => node.textContent?.trim() ?? '')
      .filter(Boolean);
    const text = textParts.join(' ').trim();
    if (text) pages.push({ text, pageNumber: i + 1 });
  }

  return pages;
}

const STATUS_COLORS: Record<Subject['status'], string> = {
  idle: 'bg-gray-100 text-gray-600',
  training: 'bg-amber-100 text-amber-700',
  ready: 'bg-emerald-100 text-emerald-700',
  error: 'bg-red-100 text-red-600',
};

const STATUS_LABELS: Record<Subject['status'], string> = {
  idle: 'Idle', training: 'Training…', ready: 'Ready', error: 'Error',
};

export default function TrainPage() {
  const router = useRouter();

  // Upload form state
  const [file, setFile] = useState<File | null>(null);
  const [isDragging, setIsDragging] = useState(false);
  const [subjectMode, setSubjectMode] = useState<'new' | 'existing'>('new');
  const [newSubjectName, setNewSubjectName] = useState('');
  const [description, setDescription] = useState('');
  const [selectedSubjectId, setSelectedSubjectId] = useState('');

  // Train progress state
  const [trainStatus, setTrainStatus] = useState<TrainStatus>('idle');
  const [progress, setProgress] = useState(0);
  const [progressMsg, setProgressMsg] = useState('');
  const [errorMsg, setErrorMsg] = useState('');
  const [successInfo, setSuccessInfo] = useState<{ chunkCount: number; subjectName: string } | null>(null);

  // Subjects list
  const [subjects, setSubjects] = useState<Subject[]>([]);
  const [loadingSubjects, setLoadingSubjects] = useState(true);
  const [subjectsError, setSubjectsError] = useState('');
  const [deletingId, setDeletingId] = useState<string | null>(null);

  const fileInputRef = useRef<HTMLInputElement>(null);

  const fetchSubjects = useCallback(async () => {
    setLoadingSubjects(true);
    setSubjectsError('');
    try {
      const res = await fetch('/api/subjects', { cache: 'no-store' });
      const data = await res.json();
      if (!res.ok) throw new Error(data?.error ?? `Could not load knowledge bases (${res.status})`);
      setSubjects(Array.isArray(data) ? data : []);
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

  const handleDrop = useCallback((e: React.DragEvent) => {
    e.preventDefault();
    setIsDragging(false);
    const dropped = e.dataTransfer.files[0];
    if (dropped) validateAndSetFile(dropped);
  }, []);

  const validateAndSetFile = (f: File) => {
    if (!ACCEPTED_MIME.includes(f.type) && !ACCEPTED_TYPES.split(',').some(ext => f.name.toLowerCase().endsWith(ext))) {
      setErrorMsg('Unsupported file type. Please upload PDF, DOCX, TXT, PPTX, or an image.');
      return;
    }
    if (f.size > MAX_DIRECT_UPLOAD_BYTES && !isPptxFile(f)) {
      setFile(null);
      setErrorMsg(getUploadTooLargeMessage(f.name));
      setSuccessInfo(null);
      setTrainStatus('idle');
      return;
    }
    setFile(f);
    setErrorMsg('');
    setSuccessInfo(null);
    setTrainStatus('idle');
  };

  const readTrainingStream = async (res: Response) => {
    if (!res.ok) throw new Error(await res.text());
    if (!res.body) throw new Error('No response stream');

    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buffer = '';
    let completed = false;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      buffer += decoder.decode(value, { stream: true });
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';

      for (const line of lines) {
        if (!line.startsWith('data: ')) continue;
        const raw = line.slice(6).trim();
        try {
          const data = JSON.parse(raw);
          if (data.error) {
            setErrorMsg(data.error);
            setTrainStatus('error');
            setProgress(0);
            return;
          }
          if (data.stage) {
            setTrainStatus(data.stage as TrainStatus);
            setProgress(data.progress ?? 0);
            setProgressMsg(data.message ?? '');
          }
          if (data.stage === 'done') {
            completed = true;
            setSuccessInfo({ chunkCount: data.chunkCount, subjectName: data.subjectName });
            setFile(null);
            setNewSubjectName('');
            setDescription('');
            setSelectedSubjectId('');
            await fetchSubjects();
          }
        } catch { /* malformed SSE line */ }
      }
    }

    if (!completed) {
      throw new Error('Training stopped before completion. Please try a smaller file or split the chapter into smaller parts.');
    }
  };

  const trainFromPptxText = async (fileToTrain: File, subjectName: string) => {
    setTrainStatus('parsing');
    setProgress(10);
    setProgressMsg('Extracting slide text in your browser…');

    const pages = await extractPptxPages(fileToTrain);
    if (pages.length === 0) {
      throw new Error('No readable slide text found in this PPTX.');
    }

    setProgress(25);
    setProgressMsg(`Found text on ${pages.length} slides…`);

    const body = JSON.stringify({
      pages,
      fileName: fileToTrain.name,
      fileType: fileToTrain.type || 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
      fileSize: fileToTrain.size,
      subjectName: subjectMode === 'new' ? subjectName : undefined,
      subjectId: subjectMode === 'existing' ? selectedSubjectId : undefined,
      description: description.trim() || undefined,
    });

    if (getUtf8ByteLength(body) > MAX_DIRECT_UPLOAD_BYTES) {
      throw new Error('The extracted slide text is still too large for one training request. Split the chapter presentation into smaller parts.');
    }

    await readTrainingStream(await fetch('/api/train-text', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body,
    }));
  };

  const trainFromUpload = async (fileToTrain: File, subjectName: string) => {
    setTrainStatus('uploading');
    setProgress(5);
    setProgressMsg('Uploading file…');

    const formData = new FormData();
    formData.append('file', fileToTrain);
    if (subjectMode === 'new') {
      formData.append('subjectName', subjectName);
      if (description.trim()) formData.append('description', description.trim());
    } else {
      formData.append('subjectId', selectedSubjectId);
    }

    await readTrainingStream(await fetch('/api/upload', { method: 'POST', body: formData }));
  };

  const handleTrain = async () => {
    if (!file) return;
    const subjectName = subjectMode === 'new' ? newSubjectName.trim() : '';
    if (subjectMode === 'new' && !subjectName) {
      setErrorMsg('Please enter a subject name.');
      return;
    }
    if (subjectMode === 'existing' && !selectedSubjectId) {
      setErrorMsg('Please select a subject.');
      return;
    }
    if (file.size > MAX_DIRECT_UPLOAD_BYTES && !isPptxFile(file)) {
      setErrorMsg(getUploadTooLargeMessage(file.name));
      return;
    }

    setErrorMsg('');
    setSuccessInfo(null);

    try {
      if (file.size > MAX_DIRECT_UPLOAD_BYTES && isPptxFile(file)) {
        await trainFromPptxText(file, subjectName);
      } else {
        await trainFromUpload(file, subjectName);
      }
    } catch (err: unknown) {
      setErrorMsg(getTrainingErrorMessage(err));
      setTrainStatus('error');
      setProgress(0);
    }
  };

  const handleDelete = async (id: string) => {
    if (!confirm('Delete this knowledge base? All training data will be lost.')) return;
    setDeletingId(id);
    try {
      await fetch(`/api/subjects/${id}`, { method: 'DELETE', cache: 'no-store' });
      await fetchSubjects();
    } finally {
      setDeletingId(null);
    }
  };

  const isTraining = ['uploading', 'parsing', 'chunking', 'embedding', 'storing'].includes(trainStatus);
  const canTrain = !!file && !isTraining && (subjectMode === 'existing' ? !!selectedSubjectId : !!newSubjectName.trim());

  return (
    <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 py-10">
      {/* Page header */}
      <div className="mb-8">
        <h1 className="text-2xl font-bold text-gray-900">Train Your AI Study Assistant</h1>
        <p className="mt-1 text-gray-500">Upload study materials and create personalized AI tutors for any subject.</p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-5 gap-8">
        {/* === Upload form (left, sticky) === */}
        <div className="lg:col-span-2">
          <div className="bg-white rounded-2xl shadow-sm border border-gray-100 p-6 sticky top-20">
            <h2 className="font-semibold text-gray-900 mb-4 flex items-center gap-2">
              <Upload className="w-4 h-4 text-indigo-600" /> Upload Study Material
            </h2>

            {/* Drop zone */}
            <div
              className={`relative border-2 border-dashed rounded-xl p-6 text-center cursor-pointer transition-colors ${
                isDragging ? 'border-indigo-400 bg-indigo-50' : file ? 'border-emerald-400 bg-emerald-50' : 'border-gray-200 hover:border-indigo-300 hover:bg-gray-50'
              }`}
              onDragOver={(e) => { e.preventDefault(); setIsDragging(true); }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={handleDrop}
            >
              <input
                ref={fileInputRef}
                type="file"
                aria-label="Upload study material"
                accept={ACCEPTED_TYPES}
                className="absolute inset-0 z-10 h-full w-full cursor-pointer opacity-0"
                onChange={(e) => { const f = e.target.files?.[0]; if (f) validateAndSetFile(f); }}
              />
              {file ? (
                <div className="relative z-20 flex items-center justify-between pointer-events-none">
                  <div className="flex items-center gap-3">
                    <div className="w-10 h-10 bg-emerald-100 rounded-lg flex items-center justify-center">
                      <FileText className="w-5 h-5 text-emerald-600" />
                    </div>
                    <div className="text-left">
                      <p className="text-sm font-medium text-gray-800 truncate max-w-[160px]">{file.name}</p>
                      <p className="text-xs text-gray-500">{formatBytes(file.size)}</p>
                      {file.size > MAX_DIRECT_UPLOAD_BYTES && isPptxFile(file) && (
                        <p className="text-xs text-emerald-600">Slide text will be extracted before training.</p>
                      )}
                    </div>
                  </div>
                  <button
                    onClick={(e) => { e.preventDefault(); e.stopPropagation(); setFile(null); setTrainStatus('idle'); setSuccessInfo(null); }}
                    className="pointer-events-auto p-1 rounded hover:bg-emerald-100 text-gray-400 hover:text-gray-600"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              ) : (
                <>
                  <div className="w-12 h-12 bg-indigo-50 rounded-xl flex items-center justify-center mx-auto mb-3">
                    <Upload className="w-6 h-6 text-indigo-400" />
                  </div>
                  <p className="text-sm font-medium text-gray-700">Drop file here or click to browse</p>
                  <p className="text-xs text-gray-400 mt-1">PDF · DOCX · TXT · PPTX · Images</p>
                  <p className="text-xs text-gray-400 mt-1">Max {formatUploadLimit()} direct upload · larger PPTX uses slide text</p>
                </>
              )}
            </div>

            {/* Subject selector */}
            <div className="mt-5 space-y-3">
              <div className="flex rounded-lg border border-gray-200 overflow-hidden text-sm">
                {(['new', 'existing'] as const).map((m) => (
                  <button
                    key={m}
                    onClick={() => setSubjectMode(m)}
                    className={`flex-1 py-2 font-medium transition-colors ${
                      subjectMode === m ? 'bg-indigo-600 text-white' : 'bg-white text-gray-500 hover:bg-gray-50'
                    }`}
                  >
                    {m === 'new' ? '+ New Subject' : 'Existing Subject'}
                  </button>
                ))}
              </div>

              {subjectMode === 'new' ? (
                <>
                  <input
                    type="text"
                    placeholder="Subject name (e.g. Calculus, Biology)"
                    value={newSubjectName}
                    onChange={(e) => setNewSubjectName(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400"
                  />
                  <textarea
                    placeholder="Description (optional)"
                    value={description}
                    onChange={(e) => setDescription(e.target.value)}
                    rows={2}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 resize-none"
                  />
                </>
              ) : (
                <div className="relative">
                  <select
                    value={selectedSubjectId}
                    onChange={(e) => setSelectedSubjectId(e.target.value)}
                    className="w-full px-3 py-2 text-sm border border-gray-200 rounded-lg focus:outline-none focus:ring-2 focus:ring-indigo-400 appearance-none bg-white"
                  >
                    <option value="">— Select a knowledge base —</option>
                    {subjects.map((s) => (
                      <option key={s.id} value={s.id}>{s.name}</option>
                    ))}
                  </select>
                  <ChevronDown className="absolute right-2.5 top-2.5 w-4 h-4 text-gray-400 pointer-events-none" />
                </div>
              )}
            </div>

            {/* Train button */}
            <button
              onClick={handleTrain}
              disabled={!canTrain}
              className="mt-4 w-full py-2.5 rounded-xl font-semibold text-sm transition-all disabled:opacity-40 disabled:cursor-not-allowed bg-indigo-600 hover:bg-indigo-700 text-white flex items-center justify-center gap-2"
            >
              {isTraining ? <Loader2 className="w-4 h-4 animate-spin" /> : <BookOpen className="w-4 h-4" />}
              {isTraining ? 'Training…' : 'Train Model'}
            </button>

            {/* Progress */}
            {isTraining && (
              <div className="mt-4 space-y-2 animate-fade-in">
                <div className="flex items-center justify-between text-xs text-gray-500">
                  <span>{progressMsg}</span>
                  <span>{progress}%</span>
                </div>
                <div className="w-full bg-gray-100 rounded-full h-1.5">
                  <div
                    className="bg-indigo-600 h-1.5 rounded-full transition-all duration-500"
                    style={{ width: `${progress}%` }}
                  />
                </div>
              </div>
            )}

            {/* Success */}
            {trainStatus === 'done' && successInfo && (
              <div className="mt-4 flex items-start gap-2 p-3 bg-emerald-50 border border-emerald-200 rounded-lg text-sm text-emerald-700 animate-fade-in">
                <CheckCircle2 className="w-4 h-4 mt-0.5 shrink-0" />
                <div>
                  <strong>{successInfo.subjectName}</strong> is ready!
                  <br />
                  <span className="text-emerald-600">{successInfo.chunkCount} knowledge chunks created.</span>
                </div>
              </div>
            )}

            {/* Error */}
            {errorMsg && (
              <div className="mt-4 flex items-start gap-2 p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-600 animate-fade-in">
                <AlertCircle className="w-4 h-4 mt-0.5 shrink-0" />
                {errorMsg}
              </div>
            )}
          </div>
        </div>

        {/* === Subjects list (right) === */}
        <div className="lg:col-span-3">
          <div className="flex items-center justify-between mb-4">
            <h2 className="font-semibold text-gray-900 flex items-center gap-2">
              My Knowledge Bases
              {subjects.length > 0 && (
                <span className="text-xs bg-indigo-100 text-indigo-700 px-2 py-0.5 rounded-full font-medium">
                  {subjects.length}
                </span>
              )}
            </h2>
          </div>

          {loadingSubjects ? (
            <div className="flex items-center justify-center py-16 text-gray-400">
              <Loader2 className="w-6 h-6 animate-spin mr-2" /> Loading…
            </div>
          ) : subjectsError ? (
            <div className="bg-red-50 rounded-2xl border border-red-100 p-6">
              <div className="flex items-start gap-3 text-red-700">
                <AlertCircle className="w-5 h-5 mt-0.5 shrink-0" />
                <div>
                  <h3 className="font-semibold">Knowledge bases unavailable</h3>
                  <p className="mt-1 text-sm text-red-600">{subjectsError}</p>
                </div>
              </div>
            </div>
          ) : subjects.length === 0 ? (
            <div className="bg-white rounded-2xl border border-dashed border-gray-200 p-12 text-center">
              <div className="w-14 h-14 bg-indigo-50 rounded-2xl flex items-center justify-center mx-auto mb-4">
                <BookOpen className="w-7 h-7 text-indigo-400" />
              </div>
              <h3 className="font-medium text-gray-700 mb-1">No knowledge bases yet</h3>
              <p className="text-sm text-gray-400">Upload a file and train your first AI assistant.</p>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
              {subjects.map((subject) => (
                <div key={subject.id} className="bg-white rounded-2xl border border-gray-100 shadow-sm overflow-hidden hover:shadow-md transition-shadow">
                  {/* Card gradient header */}
                  <div className="h-2 bg-gradient-to-r from-indigo-500 to-violet-500" />
                  <div className="p-5">
                    <div className="flex items-start justify-between mb-3">
                      <div className="flex-1 min-w-0">
                        <h3 className="font-semibold text-gray-900 truncate">{subject.name}</h3>
                        {subject.description && (
                          <p className="text-xs text-gray-400 mt-0.5 truncate">{subject.description}</p>
                        )}
                      </div>
                      <span className={`ml-2 text-xs px-2 py-0.5 rounded-full font-medium shrink-0 ${STATUS_COLORS[subject.status]}`}>
                        {STATUS_LABELS[subject.status]}
                      </span>
                    </div>

                    <div className="flex items-center gap-4 text-xs text-gray-400 mb-4">
                      <span>{subject.fileCount} file{subject.fileCount !== 1 ? 's' : ''}</span>
                      <span>·</span>
                      <span>{subject.chunkCount.toLocaleString()} chunks</span>
                      <span>·</span>
                      <span>{formatDate(subject.createdAt)}</span>
                    </div>

                    <div className="flex gap-2">
                      <button
                        onClick={() => router.push(`/chat?subject=${subject.id}`)}
                        disabled={subject.status !== 'ready'}
                        className="flex-1 flex items-center justify-center gap-1.5 py-2 px-3 text-xs font-semibold rounded-lg bg-indigo-600 hover:bg-indigo-700 text-white transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <MessageSquare className="w-3.5 h-3.5" /> Chat Now
                      </button>
                      <button
                        onClick={() => handleDelete(subject.id)}
                        disabled={deletingId === subject.id}
                        className="p-2 rounded-lg text-gray-400 hover:text-red-500 hover:bg-red-50 transition-colors"
                        title="Delete"
                      >
                        {deletingId === subject.id
                          ? <Loader2 className="w-4 h-4 animate-spin" />
                          : <Trash2 className="w-4 h-4" />}
                      </button>
                    </div>
                  </div>
                </div>
              ))}

              {/* Add more card */}
              <button
                onClick={() => fileInputRef.current?.click()}
                className="border-2 border-dashed border-gray-200 rounded-2xl p-5 flex flex-col items-center justify-center gap-2 text-gray-400 hover:border-indigo-300 hover:text-indigo-500 hover:bg-indigo-50 transition-colors min-h-[160px]"
              >
                <Plus className="w-6 h-6" />
                <span className="text-sm font-medium">Add new subject</span>
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
