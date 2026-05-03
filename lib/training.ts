import {
  createFileRecord,
  createSubject,
  getSubject,
  updateFileRecord,
  updateSubject,
} from './db';
import { chunkText } from './chunker';
import { generateEmbeddings } from './embeddings';
import { addChunks, createChunk } from './vectorStore';
import type { ParsedPage } from './fileParser';

interface TrainPagesInput {
  scope: string;
  pages: ParsedPage[];
  fileName: string;
  fileType: string;
  fileSize: number;
  subjectName?: string;
  subjectId?: string;
  description?: string;
  send: (data: object) => Promise<void>;
}

export async function trainPages({
  scope,
  pages,
  fileName,
  fileType,
  fileSize,
  subjectName,
  subjectId,
  description,
  send,
}: TrainPagesInput) {
  if (!subjectName && !subjectId) {
    await send({ error: 'Subject name or ID is required' });
    return;
  }

  let subjectIdForError: string | null = null;
  let fileRecordIdForError: string | null = null;

  try {
    const subject = subjectId
      ? await getSubject(scope, subjectId)
      : await createSubject(scope, subjectName!, description || undefined);

    if (!subject) {
      await send({ error: 'Subject not found' });
      return;
    }

    subjectIdForError = subject.id;
    await updateSubject(scope, subject.id, { status: 'training' });

    const fileRecord = await createFileRecord(scope, subject.id, fileName, fileType, fileSize);
    fileRecordIdForError = fileRecord.id;

    await send({ stage: 'chunking', progress: 35, message: 'Splitting into knowledge chunks…' });

    const allChunks = pages.flatMap((page) => chunkText(page.text, page.pageNumber));

    if (allChunks.length === 0) {
      await send({ error: 'No readable text found in the file.' });
      await updateFileRecord(scope, fileRecord.id, { status: 'error' });
      await updateSubject(scope, subject.id, { status: 'error' });
      return;
    }

    await send({
      stage: 'embedding',
      progress: 55,
      message: `Generating embeddings for ${allChunks.length} chunks…`,
      total: allChunks.length,
    });

    const embeddings = await generateEmbeddings(allChunks.map((chunk) => chunk.text), async (completed, total) => {
      await send({
        stage: 'embedding',
        progress: 55 + Math.round((completed / total) * 25),
        message: `Generated embeddings for ${completed} of ${total} chunks…`,
        completed,
        total,
      });
    });

    await send({ stage: 'storing', progress: 85, message: 'Saving to knowledge base…' });

    const chunks = allChunks.map((chunk, i) =>
      createChunk(subject.id, fileRecord.id, chunk.text, embeddings[i], fileName, chunk.pageNumber)
    );

    await addChunks(scope, subject.id, chunks);

    await updateFileRecord(scope, fileRecord.id, { status: 'trained', chunkCount: chunks.length });
    await updateSubject(scope, subject.id, {
      status: 'ready',
      fileCount: subject.fileCount + 1,
      chunkCount: subject.chunkCount + chunks.length,
    });

    await send({
      stage: 'done',
      progress: 100,
      message: 'Training complete!',
      chunkCount: chunks.length,
      subjectId: subject.id,
      subjectName: subject.name,
      fileId: fileRecord.id,
    });
  } catch (err: unknown) {
    if (fileRecordIdForError) {
      await updateFileRecord(scope, fileRecordIdForError, { status: 'error' });
    }
    if (subjectIdForError) {
      await updateSubject(scope, subjectIdForError, { status: 'error' });
    }
    await send({ error: String(err) });
  }
}
