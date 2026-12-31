import type { AIMaterial, AIQuestion } from '@/modules/exam-orchestrator';

export interface DetectedExamMetadata {
  courseCode: string | null;
  courseTitle: string;
  topics: string[];
}

const FALSE_POSITIVE_CODE_PREFIXES = new Set([
  'HTTP', 'HTTPS', 'HTML', 'JSON', 'YAML', 'ISBN', 'ISSN', 'UUID', 'UTF',
  'ISO', 'RFC', 'IEEE', 'ANSI', 'ASCII', 'PAGE', 'FIG', 'TABLE', 'CHAP',
  'PART', 'UNIT', 'WEEK', 'TEST', 'QUIZ', 'EXAM', 'NOTE', 'FILE', 'DOC',
  'PDF', 'IMG', 'PNG', 'JPG', 'JPEG', 'WEBP', 'PPT', 'PPTX', 'DOCX',
  'DNA', 'RNA', 'ATP', 'ADP', 'NAD', 'NADH', 'COVID', 'ROOM', 'HALL',
  'YEAR', 'TERM', 'SEM', 'VOL', 'NO', 'NUM', 'SEC', 'ITEM', 'CODE',
]);

const GENERIC_LABELS = new Set([
  'general',
  'study',
  'exam',
  'practice exam',
  'study practice exam',
  'material review',
  'material review assessment',
  'comprehensive material review',
  'notes',
  'lecture notes',
  'document',
  'untitled',
  'misc',
  'other',
  'review',
  'test',
  'quiz',
]);

const SKIP_HEADING_PATTERNS = [
  /^(?:university|faculty|department|school|college|institute)\s+of\b/i,
  /^(?:prepared|compiled|written|presented|submitted|lecturer|instructor|professor|dr\.?|mr\.?|mrs\.?|ms\.?)\b/i,
  /^(?:table of contents|contents|outline|syllabus|objectives|learning outcomes|references|bibliography|acknowledg)/i,
  /^(?:lecture|week|unit|chapter|module|part|section|lesson|slide|page)\s*\d+\b[:.\s-]*$/i,
  /^(?:first|second|third|fourth|\d+(?:st|nd|rd|th))\s+semester\b/i,
  /^(?:academic\s+session|session|date|time|venue|level)\b/i,
  /@|https?:\/\/|www\./i,
];

function isGenericLabel(value?: string | null): boolean {
  const cleaned = (value || '').trim().toLowerCase().replace(/\s+/g, ' ');
  if (!cleaned || cleaned.length < 3) return true;
  if (GENERIC_LABELS.has(cleaned)) return true;
  if (/^[a-z0-9]\s+exam$/i.test(cleaned)) return true;
  if (/^(?:test|quiz|exam|notes?|doc|file)\s*\d+$/i.test(cleaned)) return true;
  return false;
}

function cleanLabel(raw: string): string {
  return raw
    .replace(/^[\s#*>\-–—•·:|]+/, '')
    .replace(/[\s\-–—:|]+$/, '')
    .replace(/\s+/g, ' ')
    .trim();
}

const KNOWN_ACRONYMS = new Set([
  'AI', 'ML', 'OS', 'DB', 'DBMS', 'SQL', 'API', 'HTTP', 'HTML', 'CSS', 'XML', 'JSON',
  'CPU', 'GPU', 'RAM', 'ROM', 'ALU', 'TCP', 'UDP', 'IP', 'DNS', 'OOP', 'DSA', 'UML',
  'DNA', 'RNA', 'ATP', 'ADP', 'NAD', 'NADH', 'HIV', 'ECG', 'MRI', 'CT', 'PCR', 'ELISA',
  'GDP', 'GNP', 'VAT', 'IFRS', 'GAAP', 'GIS', 'CAD', 'VLSI', 'DSP', 'PLC', 'AC', 'DC',
  'II', 'III', 'IV', 'VI', 'VII', 'VIII', 'IX', 'XI', 'XII',
]);

function toReadableTitleCase(raw: string): string {
  const trimmed = cleanLabel(raw);
  if (!trimmed) return '';
  // Convert ALL CAPS headings to Title Case while preserving known acronyms (e.g. SQL, DNA, CPU)
  const letters = trimmed.replace(/[^A-Za-z]/g, '');
  const isMostlyUpper = letters.length >= 6 && letters === letters.toUpperCase();
  if (!isMostlyUpper) return trimmed;

  const minorWords = new Set(['a', 'an', 'and', 'as', 'at', 'by', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
  return trimmed
    .split(' ')
    .map((word, idx) => {
      if (KNOWN_ACRONYMS.has(word.toUpperCase())) {
        return word.toUpperCase();
      }
      const lower = word.toLowerCase();
      if (idx > 0 && minorWords.has(lower)) return lower;
      return lower.charAt(0).toUpperCase() + lower.slice(1);
    })
    .join(' ');
}

export function extractCourseCodeFromContent(text?: string | null): string | null {
  if (!text) return null;
  const sample = String(text).slice(0, 4000);
  const pattern = /\b([A-Za-z]{2,4})\s*[-]?\s*(\d{3}[A-Za-z]?)\b/g;
  let match: RegExpExecArray | null;
  while ((match = pattern.exec(sample)) !== null) {
    const prefix = match[1].toUpperCase();
    const num = match[2].toUpperCase();
    if (FALSE_POSITIVE_CODE_PREFIXES.has(prefix)) continue;
    // Skip obvious years or tiny numeric noise
    if (/^(?:19|20)\d\d$/.test(num)) continue;
    return `${prefix} ${num}`;
  }
  return null;
}

function extractExplicitCourseTitleFromMaterial(
  content: string,
  courseCode: string | null
): string | null {
  const head = content.slice(0, 2800);
  const lines = head
    .split(/\r?\n/)
    .map((l) => cleanLabel(l))
    .filter((l) => l.length >= 4 && l.length <= 130);

  // 1. Explicit metadata header lines: "Course Title: Operating Systems", "Subject: ..."
  for (const line of lines.slice(0, 24)) {
    const labeled = line.match(
      /^(?:course\s+(?:title|name)|subject(?:\s+title)?|module\s+title|topic)\s*[:\-–—]\s*(.+)$/i
    );
    if (labeled?.[1]) {
      const candidate = toReadableTitleCase(labeled[1]);
      if (candidate.length >= 4 && !isGenericLabel(candidate)) {
        return candidate.slice(0, 110);
      }
    }
  }

  // 2. Inline "<COURSE CODE> : <Course Name>" or "<COURSE CODE> - <Course Name>"
  if (courseCode) {
    const [prefix, num] = courseCode.split(' ');
    const codeInlineRe = new RegExp(
      `\\b${prefix}\\s*[-]?\\s*${num}\\s*[:\\-–—|]+\\s*([^\\n|]{4,100})`,
      'i'
    );
    for (const line of lines.slice(0, 24)) {
      const hit = line.match(codeInlineRe);
      if (hit?.[1]) {
        const candidate = toReadableTitleCase(hit[1]);
        if (candidate.length >= 4 && !isGenericLabel(candidate)) {
          return candidate.slice(0, 110);
        }
      }
    }

    // 2b. Course code on line i followed immediately by the course title on line i+1
    const codeOnlyRe = new RegExp(`^${prefix}\\s*[-]?\\s*${num}$`, 'i');
    for (let i = 0; i < Math.min(lines.length - 1, 18); i++) {
      if (codeOnlyRe.test(lines[i])) {
        const nextLine = toReadableTitleCase(lines[i + 1]);
        if (
          nextLine.length >= 5 &&
          nextLine.length <= 90 &&
          !isGenericLabel(nextLine) &&
          !SKIP_HEADING_PATTERNS.some((re) => re.test(nextLine))
        ) {
          return nextLine.slice(0, 110);
        }
      }
    }
  }

  // 3. Clean title-like heading in the first few lines (no sentence-ending period, 2-10 words)
  for (const line of lines.slice(0, 8)) {
    if (SKIP_HEADING_PATTERNS.some((re) => re.test(line))) continue;
    if (/[.?!]$/.test(line)) continue;
    if (/^\d+[\s.)]*$/.test(line)) continue;
    const strippedCode = courseCode
      ? cleanLabel(line.replace(new RegExp(`\\b${courseCode.replace(' ', '\\s*[-]?\\s*')}\\b`, 'ig'), ''))
      : line;
    const words = strippedCode.split(/\s+/).filter(Boolean);
    if (words.length >= 2 && words.length <= 10 && strippedCode.length >= 6 && strippedCode.length <= 85) {
      const candidate = toReadableTitleCase(strippedCode);
      if (!isGenericLabel(candidate)) {
        return candidate.slice(0, 110);
      }
    }
  }

  return null;
}

function rankLabels(values: Array<string | undefined | null>): string[] {
  const counts = new Map<string, { label: string; count: number }>();
  for (const raw of values) {
    const cleaned = cleanLabel(String(raw || ''));
    if (isGenericLabel(cleaned)) continue;
    const key = cleaned.toLowerCase();
    const existing = counts.get(key);
    if (existing) {
      existing.count += 1;
    } else {
      counts.set(key, { label: cleaned, count: 1 });
    }
  }
  return [...counts.values()]
    .sort((a, b) => b.count - a.count)
    .map((entry) => entry.label);
}

/**
 * Derive authoritative course code, course title, and topic tags strictly from
 * the uploaded material content and the AI-generated questions.
 *
 * Manual user-entered exam titles and course codes are intentionally excluded
 * so shared Community Marketplace listings stay accurate and non-deceptive.
 */
export function detectAuthoritativeExamMetadata(params: {
  materials?: AIMaterial[];
  generatedQuestions?: AIQuestion[];
  fallbackTopics?: string;
}): DetectedExamMetadata {
  const materials = Array.isArray(params.materials) ? params.materials : [];
  const questions = Array.isArray(params.generatedQuestions) ? params.generatedQuestions : [];

  const combinedMaterialContent = materials
    .map((m) => (typeof m?.content === 'string' ? m.content : ''))
    .filter(Boolean)
    .join('\n\n');

  // 1. Authoritative course code: material body first, then AI-generated subjects/topics
  const questionSubjects = rankLabels(questions.map((q) => q.subject));
  const questionTopics = rankLabels(questions.map((q) => q.topic));

  const courseCode =
    extractCourseCodeFromContent(combinedMaterialContent) ||
    extractCourseCodeFromContent(questionSubjects.join(' ')) ||
    extractCourseCodeFromContent(questionTopics.join(' ')) ||
    (materials.length === 0 ? extractCourseCodeFromContent(params.fallbackTopics) : null);

  // 2. Authoritative topics list: actual AI-generated question topics first
  const fallbackTopicList = (params.fallbackTopics || '')
    .split(',')
    .map((t) => cleanLabel(t))
    .filter((t) => !isGenericLabel(t));

  const topics = (questionTopics.length > 0 ? questionTopics : fallbackTopicList).slice(0, 8);

  // 3. Authoritative course title
  let courseTitle = '';

  if (combinedMaterialContent) {
    const headerTitle = extractExplicitCourseTitleFromMaterial(combinedMaterialContent, courseCode);
    if (headerTitle) {
      courseTitle = headerTitle;
    }
  }

  if (!courseTitle) {
    const primarySubject = questionSubjects[0] || '';
    const primaryTopics = questionTopics.filter(
      (t) => !primarySubject || t.toLowerCase() !== primarySubject.toLowerCase()
    );

    if (primarySubject && primaryTopics.length > 0) {
      const topicPart = primaryTopics.slice(0, 2).join(' & ');
      const candidate = `${primarySubject}: ${topicPart}`;
      courseTitle = candidate.length <= 105 ? candidate : `${primarySubject}: ${primaryTopics[0]}`;
    } else if (primarySubject) {
      courseTitle = primarySubject;
    } else if (questionTopics.length > 0) {
      courseTitle = questionTopics.slice(0, 2).join(' & ');
    } else if (fallbackTopicList.length > 0) {
      courseTitle = fallbackTopicList.slice(0, 2).join(' & ');
    } else if (courseCode) {
      courseTitle = `${courseCode} Practice Exam`;
    } else {
      courseTitle = 'Practice Exam';
    }
  }

  // Strip redundant leading course code if courseCode badge will already display it cleanly
  if (courseCode && courseTitle.length > courseCode.length + 4) {
    const prefixRe = new RegExp(`^${courseCode.replace(' ', '\\s*[-]?\\s*')}\\s*[:\\-–—|]+\\s*`, 'i');
    const stripped = courseTitle.replace(prefixRe, '').trim();
    if (stripped.length >= 4 && !isGenericLabel(stripped)) {
      courseTitle = stripped;
    }
  }

  return {
    courseCode,
    courseTitle: courseTitle.slice(0, 115),
    topics,
  };
}
