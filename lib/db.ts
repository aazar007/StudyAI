import { v4 as uuidv4 } from 'uuid';
import { getJson, setJson } from './storage';

export interface Subject {
  id: string;
  name: string;
  description?: string;
  fileCount: number;
  chunkCount: number;
  status: 'idle' | 'training' | 'ready' | 'error';
  createdAt: string;
  updatedAt: string;
}

export interface FileRecord {
  id: string;
  subjectId: string;
  fileName: string;
  fileType: string;
  fileSize: number;
  uploadDate: string;
  status: 'processing' | 'trained' | 'error';
  chunkCount: number;
}

interface DbData {
  subjects: Subject[];
  files: FileRecord[];
}

function dbKey(scope: string) {
  return `db/${scope}/db`;
}

function emptyDb(): DbData {
  return { subjects: [], files: [] };
}

async function readDb(scope: string): Promise<DbData> {
  const data = await getJson<Partial<DbData>>(dbKey(scope), emptyDb());
  return {
    subjects: Array.isArray(data.subjects) ? data.subjects : [],
    files: Array.isArray(data.files) ? data.files : [],
  };
}

async function writeDb(scope: string, data: DbData) {
  await setJson(dbKey(scope), data);
}

export async function createSubject(scope: string, name: string, description?: string): Promise<Subject> {
  const db = await readDb(scope);
  const now = new Date().toISOString();
  const subject: Subject = {
    id: uuidv4(),
    name,
    description,
    fileCount: 0,
    chunkCount: 0,
    status: 'idle',
    createdAt: now,
    updatedAt: now,
  };

  db.subjects.unshift(subject);
  await writeDb(scope, db);
  return subject;
}

export async function getSubjects(scope: string): Promise<Subject[]> {
  const db = await readDb(scope);
  return [...db.subjects].sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function getSubject(scope: string, id: string): Promise<Subject | undefined> {
  const db = await readDb(scope);
  return db.subjects.find((subject) => subject.id === id);
}

export async function updateSubject(scope: string, id: string, updates: Partial<Subject>): Promise<Subject | null> {
  const db = await readDb(scope);
  const index = db.subjects.findIndex((subject) => subject.id === id);
  if (index === -1) return null;

  db.subjects[index] = {
    ...db.subjects[index],
    ...updates,
    id,
    updatedAt: new Date().toISOString(),
  };

  await writeDb(scope, db);
  return db.subjects[index];
}

export async function deleteSubject(scope: string, id: string): Promise<boolean> {
  const db = await readDb(scope);
  const nextSubjects = db.subjects.filter((subject) => subject.id !== id);
  const deleted = nextSubjects.length !== db.subjects.length;

  if (!deleted) return false;

  db.subjects = nextSubjects;
  db.files = db.files.filter((file) => file.subjectId !== id);
  await writeDb(scope, db);
  return true;
}

export async function createFileRecord(
  scope: string,
  subjectId: string,
  fileName: string,
  fileType: string,
  fileSize: number
): Promise<FileRecord> {
  const db = await readDb(scope);
  const file: FileRecord = {
    id: uuidv4(),
    subjectId,
    fileName,
    fileType,
    fileSize,
    uploadDate: new Date().toISOString(),
    status: 'processing',
    chunkCount: 0,
  };

  db.files.push(file);
  await writeDb(scope, db);
  return file;
}

export async function getFilesBySubject(scope: string, subjectId: string): Promise<FileRecord[]> {
  const db = await readDb(scope);
  return db.files.filter((file) => file.subjectId === subjectId);
}

export async function updateFileRecord(scope: string, id: string, updates: Partial<FileRecord>): Promise<FileRecord | null> {
  const db = await readDb(scope);
  const index = db.files.findIndex((file) => file.id === id);
  if (index === -1) return null;

  db.files[index] = {
    ...db.files[index],
    ...updates,
    id,
  };

  await writeDb(scope, db);
  return db.files[index];
}
