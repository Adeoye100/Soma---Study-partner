import React, { useState, useCallback, useEffect, useMemo } from 'react';
import { User } from '@supabase/supabase-js';
import ExamScreen from './ExamScreen';
import InfoModal from './InfoModal';
import ResultsScreen from './ResultsScreen';
import { Question, ExamConfig, ExamResult } from '../types';
import ProfileSettingsModal from './ProfileSettingsModal';
import DashboardLayout from './dashboard/DashboardLayout';
import { DashboardView } from './dashboard/types';
import { useAuth } from '../context/AuthContext';
import { computeActiveStudyStreak, loadUploadedFiles } from '../utils/studyStreak';

type AppState = 'setup' | 'exam' | 'results';

interface MainAppProps {
  user: User;
  onLogout: () => void;
  onAvatarUpdate: (newAvatarUrl: string) => void;
}

const MainApp: React.FC<MainAppProps> = ({ user, onLogout, onAvatarUpdate }) => {
  const { updateDisplayName } = useAuth();
  const [appState, setAppState] = useState<AppState>('setup');
  const [dashboardView, setDashboardView] = useState<DashboardView>('studio');
  const [questions, setQuestions] = useState<Question[]>([]);
  const [examConfig, setExamConfig] = useState<ExamConfig | null>(null);
  const [currentResult, setCurrentResult] = useState<ExamResult | null>(null);
  const historyStorageKey = user?.id ? `examHistory::${user.id}` : 'examHistory';
  const [examHistory, setExamHistory] = useState<ExamResult[]>(() => {
    try {
      const savedHistory = localStorage.getItem(historyStorageKey);
      return savedHistory ? JSON.parse(savedHistory) : [];
    } catch {
      return [];
    }
  });
  const [showProfileSettingsModal, setShowProfileSettingsModal] = useState(false);
  const [showInfoModal, setShowInfoModal] = useState(false);

  // Reload account-scoped exam history whenever the authenticated subject changes
  useEffect(() => {
    try {
      const savedHistory = localStorage.getItem(historyStorageKey);
      setExamHistory(savedHistory ? JSON.parse(savedHistory) : []);
    } catch {
      setExamHistory([]);
    }
  }, [historyStorageKey]);

  const handleExamStart = useCallback((qs: Question[], config: ExamConfig) => {
    setQuestions(qs);
    setExamConfig(config);
    setAppState('exam');
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(historyStorageKey, JSON.stringify(examHistory));
    } catch {
      // Ignore storage quota errors cleanly
    }
  }, [examHistory, historyStorageKey]);

  const handleExamFinish = useCallback((result: ExamResult) => {
    const maxScore = result.evaluations.length * 10;
    const totalScore = result.evaluations.reduce((sum, e) => sum + (e.score || 0), 0);
    const computedScore = typeof result.score === 'number'
      ? result.score
      : (maxScore > 0 ? Math.round((totalScore / maxScore) * 100) : 0);

    const completedResult: ExamResult = {
      ...result,
      score: computedScore,
      totalQuestions: result.totalQuestions ?? result.questions.length,
      date: result.date || new Date().toISOString(),
    };

    setCurrentResult(completedResult);
    setExamHistory(prev => [completedResult, ...prev.slice(0, 49)]);
    setAppState('results');
  }, []);

  const handleViewHistoryResult = (result: ExamResult) => {
    setCurrentResult(result);
    setAppState('results');
  };

  const handleRestart = useCallback((finalResult: ExamResult) => {
    setExamHistory(prev => {
      const alreadyRecorded = finalResult.date && prev.some(item => item.date === finalResult.date);
      if (alreadyRecorded) return prev;
      const resultWithDate = { ...finalResult, date: finalResult.date || new Date().toISOString() };
      return [resultWithDate, ...prev.slice(0, 49)];
    });

    setQuestions([]);
    setExamConfig(null);
    setCurrentResult(null);
    setAppState('setup');
  }, []);

  const handleClearHistory = useCallback(() => {
    if (window.confirm('Are you sure you want to clear all exam history? This action cannot be undone.')) {
      setExamHistory([]);
    }
  }, []);

  const handleOpenProfileSettings = useCallback(() => {
    setShowProfileSettingsModal(true);
  }, []);

  const activeStreak = useMemo(
    () => computeActiveStudyStreak(examHistory, loadUploadedFiles(user?.id)),
    [examHistory, showProfileSettingsModal, user?.id]
  );

  const handleNavigateToAnalytics = useCallback(() => {
    setShowProfileSettingsModal(false);
    setAppState('setup');
    setDashboardView('analytics');
  }, []);

  if (appState === 'exam' && examConfig) {
    return (
      <div className="min-h-screen bg-base text-text-1">
        <ExamScreen questions={questions} config={examConfig} onFinish={handleExamFinish} />
      </div>
    );
  }

  if (appState === 'results' && currentResult) {
    return (
      <div className="min-h-screen bg-base text-text-1">
        <ResultsScreen result={currentResult} onRestart={handleRestart} />
      </div>
    );
  }

  return (
    <>
      {showInfoModal && <InfoModal onClose={() => setShowInfoModal(false)} />}
      {showProfileSettingsModal && (
        <ProfileSettingsModal
          user={user}
          onClose={() => setShowProfileSettingsModal(false)}
          onAvatarUpdate={onAvatarUpdate}
          onDisplayNameUpdate={updateDisplayName}
          streakDays={activeStreak}
          onNavigateToAnalytics={handleNavigateToAnalytics}
        />
      )}
      <DashboardLayout
        user={user}
        history={examHistory}
        activeView={dashboardView}
        onSelectView={setDashboardView}
        onExamStart={handleExamStart}
        onViewResult={handleViewHistoryResult}
        onClearHistory={handleClearHistory}
        onLogout={onLogout}
        onOpenProfileSettings={handleOpenProfileSettings}
        onOpenInfoModal={() => setShowInfoModal(true)}
      />
    </>
  );
};

export default MainApp;
