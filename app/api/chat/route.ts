import { NextRequest } from 'next/server';
import { getChatModelName, getGeminiClient } from '@/lib/gemini';
import { generateEmbedding } from '@/lib/embeddings';
import { searchChunks } from '@/lib/vectorStore';
import { getSubject } from '@/lib/db';
import { getClientScope, scopeHeaders } from '@/lib/clientScope';
import { createSseStream, sseResponse } from '@/lib/sse';

type Mode = 'general' | 'summarize' | 'explain' | 'solve' | 'quiz' | 'steps';

const MODE_INSTRUCTIONS: Record<Mode, string> = {
  general:
    "Answer the user's question based on the provided material. Be clear and educational.",
  summarize:
    'Provide a comprehensive, well-organized summary using ## headings and bullet points. Cover all key topics and main ideas from the material.',
  explain:
    'Explain the concept in simple, easy-to-understand language suitable for a student. Use relatable analogies, avoid jargon, and build from simple to complex.',
  solve:
    'Solve the problem step by step. Number each step clearly. Show all formulas, calculations, and reasoning. Explain WHY each step is taken.',
  quiz:
    'Generate a quiz with 5-8 varied questions (multiple choice, true/false, and short answer) based on the material. Format clearly and provide answers at the end with explanations.',
  steps:
    'Give a detailed step-by-step explanation. Number each step. Include practical examples and tips for each step. Make it easy to follow.',
};

export async function POST(request: NextRequest) {
  const clientScope = getClientScope(request);
  try {
    const { message, subjectId, mode = 'general', history = [] } = await request.json();

    if (!message?.trim()) {
      return new Response(JSON.stringify({ error: 'Message is required' }), {
        status: 400,
        headers: scopeHeaders(clientScope),
      });
    }
    if (!subjectId) {
      return new Response(JSON.stringify({ error: 'Subject ID is required' }), {
        status: 400,
        headers: scopeHeaders(clientScope),
      });
    }

    const subject = await getSubject(clientScope.scope, subjectId);
    if (!subject) {
      return new Response(JSON.stringify({ error: 'Subject not found' }), {
        status: 404,
        headers: scopeHeaders(clientScope),
      });
    }

    const queryEmbedding = await generateEmbedding(message);
    const relevantChunks = await searchChunks(clientScope.scope, subjectId, queryEmbedding, 5);

    const sources: string[] = [];
    const contextText = relevantChunks
      .map((chunk, i) => {
        const parts = [chunk.fileName, chunk.pageNumber ? `Page ${chunk.pageNumber}` : null].filter(Boolean);
        const source = parts.join(', ');
        if (source && !sources.includes(source)) sources.push(source);
        return `[Excerpt ${i + 1}${source ? ` — ${source}` : ''}]:\n${chunk.text}`;
      })
      .join('\n\n---\n\n');

    const systemPrompt = `You are StudyAI, a helpful and patient study tutor for the subject: "${subject.name}".

${MODE_INSTRUCTIONS[mode as Mode] ?? MODE_INSTRUCTIONS.general}

${contextText ? `## Relevant material from the uploaded files:\n\n${contextText}\n\n---\n\n` : ''}## Important rules:
- Base your answers primarily on the material provided above.
- If the answer is clearly not in the uploaded material, respond: "I could not find this information in the uploaded material." — then optionally offer a brief general explanation if the user would find it helpful.
- Always respond in the same language as the user's message (Arabic or English).
- Cite the source excerpt number and file when referencing specific content.
- For math/science: show every step and formula clearly.
- For summaries: use ## headings and bullet lists.
- For explanations: use simple language and include examples.
- For quizzes: format questions clearly and put answers at the end.
- Be encouraging and educational in tone.`;

    const chatHistory = history
      .slice(-8)
      .map((m: { role: string; content: string }) => ({
        role: m.role === 'assistant' ? 'model' : 'user',
        parts: [{ text: m.content }],
      }));

    const geminiModel = getGeminiClient().getGenerativeModel({
      model: getChatModelName(),
      systemInstruction: systemPrompt,
      generationConfig: { maxOutputTokens: 2500, temperature: 0.5 },
    });

    const chat = geminiModel.startChat({ history: chatHistory });
    const sse = createSseStream();

    (async () => {
      try {
        if (sources.length > 0) {
          await sse.send({ sources });
        }

        const result = await chat.sendMessageStream(message);

        for await (const chunk of result.stream) {
          const text = chunk.text();
          if (text) {
            await sse.send({ content: text });
          }
        }

        await sse.send('[DONE]');
      } catch (err) {
        await sse.send({ content: `\n\n*Error: ${String(err)}*` });
        await sse.send('[DONE]');
      } finally {
        await sse.close();
      }
    })();

    return sseResponse(sse.readable, { headers: scopeHeaders(clientScope) });
  } catch (err: unknown) {
    return new Response(JSON.stringify({ error: String(err) }), {
      status: 500,
      headers: scopeHeaders(clientScope),
    });
  }
}
