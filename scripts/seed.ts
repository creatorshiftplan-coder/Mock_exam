/**
 * Question bank seeding script (server-side only — uses the service role key,
 * which bypasses RLS; never ship it in the app).
 *
 * Usage:
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/seed.ts scripts/sample-questions.json
 *   SUPABASE_URL=... SUPABASE_SERVICE_ROLE_KEY=... npx tsx scripts/seed.ts questions.csv
 *
 * JSON: array of question objects (see scripts/sample-questions.json).
 * CSV: header row with the same field names:
 *   question_text,option_a,option_b,option_c,option_d,correct_option,
 *   explanation,subject,topic,difficulty,exam_name,exam_year
 */

import { readFileSync } from 'node:fs';
import { createClient } from '@supabase/supabase-js';

interface QuestionRow {
  question_text: string;
  option_a: string;
  option_b: string;
  option_c: string;
  option_d: string;
  correct_option: string;
  explanation?: string | null;
  subject: string;
  topic?: string | null;
  difficulty: string;
  exam_name?: string | null;
  exam_year?: number | null;
}

const BATCH_SIZE = 500;

function fail(msg: string): never {
  console.error(`error: ${msg}`);
  process.exit(1);
}

/** Minimal RFC-4180-ish CSV parser (quoted fields, escaped quotes, newlines in quotes). */
function parseCsv(text: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQuotes) {
      if (c === '"') {
        if (text[i + 1] === '"') {
          field += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        field += c;
      }
    } else if (c === '"') {
      inQuotes = true;
    } else if (c === ',') {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field);
      field = '';
      if (row.length > 1 || (row[0] ?? '').trim() !== '') rows.push(row);
      row = [];
    } else {
      field += c;
    }
  }
  if (field !== '' || row.length > 0) {
    row.push(field);
    if (row.length > 1 || (row[0] ?? '').trim() !== '') rows.push(row);
  }
  return rows;
}

function loadRows(path: string): QuestionRow[] {
  const raw = readFileSync(path, 'utf8');
  if (path.endsWith('.json')) {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) fail('JSON file must contain an array of questions');
    return parsed as QuestionRow[];
  }
  if (path.endsWith('.csv')) {
    const table = parseCsv(raw);
    const header = table.shift();
    if (!header) fail('CSV file is empty');
    const idx = (name: string) => header.indexOf(name);
    const required = [
      'question_text', 'option_a', 'option_b', 'option_c', 'option_d',
      'correct_option', 'subject', 'difficulty',
    ];
    for (const col of required) {
      if (idx(col) === -1) fail(`CSV missing required column: ${col}`);
    }
    const opt = (r: string[], name: string) => {
      const i = idx(name);
      const v = i === -1 ? '' : (r[i] ?? '').trim();
      return v === '' ? null : v;
    };
    return table.map((r) => ({
      question_text: (r[idx('question_text')] ?? '').trim(),
      option_a: (r[idx('option_a')] ?? '').trim(),
      option_b: (r[idx('option_b')] ?? '').trim(),
      option_c: (r[idx('option_c')] ?? '').trim(),
      option_d: (r[idx('option_d')] ?? '').trim(),
      correct_option: (r[idx('correct_option')] ?? '').trim().toUpperCase(),
      explanation: opt(r, 'explanation'),
      subject: (r[idx('subject')] ?? '').trim(),
      topic: opt(r, 'topic'),
      difficulty: (r[idx('difficulty')] ?? '').trim().toLowerCase(),
      exam_name: opt(r, 'exam_name'),
      exam_year: opt(r, 'exam_year') ? Number(opt(r, 'exam_year')) : null,
    }));
  }
  fail('Unsupported file type — use .json or .csv');
}

function validate(rows: QuestionRow[]): void {
  rows.forEach((q, i) => {
    const at = `row ${i + 1}`;
    if (!q.question_text) fail(`${at}: question_text is required`);
    if (!q.option_a || !q.option_b || !q.option_c || !q.option_d)
      fail(`${at}: all four options are required`);
    if (!['A', 'B', 'C', 'D'].includes(q.correct_option))
      fail(`${at}: correct_option must be A/B/C/D (got "${q.correct_option}")`);
    if (!q.subject) fail(`${at}: subject is required`);
    if (!['easy', 'medium', 'hard'].includes(q.difficulty))
      fail(`${at}: difficulty must be easy/medium/hard (got "${q.difficulty}")`);
    if (q.exam_year != null && Number.isNaN(q.exam_year)) fail(`${at}: exam_year must be a number`);
  });
}

async function main() {
  const path = process.argv[2];
  if (!path) fail('usage: tsx scripts/seed.ts <questions.json|questions.csv>');

  const url = process.env.SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) {
    fail('set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY environment variables');
  }

  const rows = loadRows(path);
  if (rows.length === 0) fail('no questions found in file');
  validate(rows);

  const supabase = createClient(url, serviceKey, { auth: { persistSession: false } });

  let inserted = 0;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const batch = rows.slice(i, i + BATCH_SIZE);
    const { error } = await supabase.from('questions').insert(batch);
    if (error) fail(`insert failed at batch ${i / BATCH_SIZE + 1}: ${error.message}`);
    inserted += batch.length;
    console.log(`inserted ${inserted}/${rows.length}`);
  }

  console.log(`done — seeded ${inserted} questions`);
}

void main();
