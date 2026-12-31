import {
  detectAuthoritativeExamMetadata,
  extractCourseCodeFromContent,
} from '../courseMetadataDetector';
import { ExamOrchestrator } from '@/modules/exam-orchestrator';
import { InMemoryStoreAdapter } from '@/adapters/store/in-memory.adapter';

describe('courseMetadataDetector', () => {
  it('extracts university course code and course title from material header while ignoring false positives', () => {
    expect(extractCourseCodeFromContent('HTTP 404 Error on PAGE 102 and ISO 9001')).toBeNull();

    const detected = detectAuthoritativeExamMetadata({
      materials: [
        {
          content:
            'UNIVERSITY OF LAGOS\nCSC 301: DATA STRUCTURES AND ALGORITHMS\nLecture 1\nBinary trees and graph traversal.',
          mimeType: 'text/plain',
          title: 'random-misleading-file.pdf',
        },
      ],
      generatedQuestions: [
        {
          question_text: 'What is the height of a balanced binary search tree?',
          question_type: 'OBJECTIVE',
          options: ['O(1)', 'O(log n)'],
          correct_answer: 'O(log n)',
          topic: 'Binary Trees',
          subject: 'Data Structures',
        },
      ],
    });

    expect(detected.courseCode).toBe('CSC 301');
    expect(detected.courseTitle).toBe('Data Structures and Algorithms');
    expect(detected.topics).toEqual(['Binary Trees']);
  });

  it('derives an accurate title from AI-generated question subjects and topics when notes have no explicit header', () => {
    const detected = detectAuthoritativeExamMetadata({
      materials: [
        {
          content:
            'Complexes I, III, and IV pump protons across the inner mitochondrial membrane to drive ATP synthase.',
          mimeType: 'text/plain',
        },
      ],
      generatedQuestions: [
        {
          question_text: 'Which complex uses O2 as the final electron acceptor?',
          question_type: 'OBJECTIVE',
          options: ['Complex I', 'Complex IV'],
          correct_answer: 'Complex IV',
          topic: 'Oxidative Phosphorylation',
          subject: 'Cellular Respiration',
        },
        {
          question_text: 'What enzyme phosphorylates ADP using the proton gradient?',
          question_type: 'OBJECTIVE',
          options: ['ATP synthase', 'Hexokinase'],
          correct_answer: 'ATP synthase',
          topic: 'ATP Synthase',
          subject: 'Cellular Respiration',
        },
      ],
    });

    expect(detected.courseCode).toBeNull();
    expect(detected.courseTitle).toBe('Cellular Respiration: Oxidative Phosphorylation & ATP Synthase');
    expect(detected.topics).toEqual(['Oxidative Phosphorylation', 'ATP Synthase']);
  });

  it('overrides deceptive user-supplied titles and course codes when ExamOrchestrator publishes a public exam', async () => {
    const store = new InMemoryStoreAdapter();
    const orchestrator = new ExamOrchestrator(
      store,
      async () => [
        {
          question_text: 'Under Adams v Lindsell, when does postal acceptance take effect?',
          question_type: 'OBJECTIVE',
          options: ['When posted', 'When read'],
          correct_answer: 'When posted',
          topic: 'Postal Acceptance Rule',
          subject: 'Contract Law',
        },
      ],
      async () => ({ score: 10, feedback: 'Correct.', isCorrect: true, topic: 'Postal Acceptance Rule' })
    );

    const output = await orchestrator.generate({
      userId: 'user_student_1',
      title: 'Fake Quantum Physics Final',
      courseCode: 'PHY 999',
      courseTitle: 'Fake Quantum Physics Final',
      topics: 'Fake Quantum Physics',
      type: 'OBJECTIVE',
      difficulty: 'medium',
      numQuestions: 1,
      isPublic: true,
      materials: [
        {
          content: 'COURSE TITLE: Law of Contract\nLAW 201\nOffer, acceptance, and consideration.',
          mimeType: 'text/plain',
        },
      ],
    });

    expect(output.exam.course_code).toBe('LAW 201');
    expect(output.exam.title).toBe('Law of Contract');
    expect(output.exam.course_title).toBe('Law of Contract');
    expect(output.exam.topics).toEqual(['Postal Acceptance Rule']);

    const stored = await store.getPublicExam(output.exam.id);
    expect(stored?.course_code).toBe('LAW 201');
    expect(stored?.course_title).toBe('Law of Contract');
    expect(stored?.title).toBe('Law of Contract');
  });
});
