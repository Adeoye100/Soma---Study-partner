import React, { useState } from 'react';
import { ExternalLink, Mail, X } from 'lucide-react';
import { WhatsAppIcon } from '@/components/brand-icons';
import { SOMMA_LEGAL_LINKS } from '../utils/legalLinks';
import TeamCreditsSection from './TeamCreditsSection';

export type InfoModalTab = 'faq' | 'credits' | 'terms';

interface InfoModalProps {
  onClose: () => void;
  initialTab?: InfoModalTab;
}

const FAQContent: React.FC = () => (
  <div className="space-y-5">
    <h3 className="text-xl font-bold text-foreground">Frequently Asked Questions</h3>

    <div>
      <h4 className="font-semibold text-foreground">1. What is Somma?</h4>
      <p className="mt-1 text-muted-foreground">
        Somma is a study app that turns your notes into timed practice exams, grades your answers with reference links, and tracks weak topics.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">2. Who built Somma?</h4>
      <p className="mt-1 text-muted-foreground">
        Somma was built by <strong className="font-semibold text-foreground">Adeoye Opeyemi</strong>.
      </p>
      <div className="flex flex-wrap items-center gap-4 mt-2">
        <a href="mailto:adeoyeopeyemi951@gmail.com" className="flex items-center gap-2 text-sm text-foreground underline underline-offset-2 hover:opacity-80">
          <Mail className="h-4 w-4" aria-hidden="true" /> adeoyeopeyemi951@gmail.com
        </a>
        <a href="https://wa.me/2348124068599" target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-foreground underline underline-offset-2 hover:opacity-80">
          <WhatsAppIcon className="h-4 w-4" /> +234 812 406 8599
        </a>
      </div>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">3. Is my data private?</h4>
      <p className="mt-1 text-muted-foreground">
        Yes. Your uploaded files and exam scores stay private to your account. Optional proctoring runs inside your browser and auto-deletes temporary face data after your exam ends. Free-tier exam papers shared to the Community Exam Marketplace never expose your email, user ID, or scores.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">4. How are exams built and graded?</h4>
      <p className="mt-1 text-muted-foreground">
        Somma generates objective and written questions from your files, cross-checks key claims against external sources, and links verified references after you submit.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">5. How do free starter exams and the Marketplace work?</h4>
      <p className="mt-1 text-muted-foreground">
        Each verified account gets 3 free starter AI exam generations. After those 3 are used, you can continue taking unlimited community exams in the Exam Marketplace at zero AI cost.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">6. Where can I read the full legal documentation?</h4>
      <p className="mt-1 text-muted-foreground">
        All policies are published and periodically updated on the{' '}
        <a
          href={SOMMA_LEGAL_LINKS.home}
          target="_blank"
          rel="noopener noreferrer"
          className="text-foreground underline underline-offset-2 hover:opacity-80"
        >
          Somma Documentation and Legal Reference portal
        </a>.
      </p>
    </div>
  </div>
);

const TermsContent: React.FC = () => (
  <div className="space-y-5">
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <h3 className="text-xl font-bold text-foreground">Terms and Conditions</h3>
      <p className="text-xs font-mono text-muted-foreground">Effective: December 26, 2026</p>
    </div>

    <div className="border border-border bg-surface-2/60 p-4 space-y-2.5">
      <p className="text-[11px] font-mono uppercase tracking-wider text-muted-foreground">
        Official Legal Reference (Somma Docs)
      </p>
      <div className="flex flex-wrap gap-2">
        {[
          { label: 'Privacy Policy', href: SOMMA_LEGAL_LINKS.privacy },
          { label: 'Terms of Service', href: SOMMA_LEGAL_LINKS.terms },
          { label: 'Refund & Disclaimer', href: SOMMA_LEGAL_LINKS.refund },
          { label: 'Cookie Policy', href: SOMMA_LEGAL_LINKS.cookies },
          { label: 'Software EULA', href: SOMMA_LEGAL_LINKS.eula },
        ].map((item) => (
          <a
            key={item.label}
            href={item.href}
            target="_blank"
            rel="noopener noreferrer"
            className="inline-flex items-center gap-1.5 border border-border bg-base px-2.5 py-1.5 text-xs font-mono text-foreground hover:border-primary transition-colors"
          >
            <span>{item.label}</span>
            <ExternalLink className="size-3" aria-hidden="true" />
          </a>
        ))}
      </div>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">1. Use of Somma</h4>
      <p className="mt-1 text-muted-foreground">
        By using Somma, you agree to these Terms, our Privacy Policy, Refund Policy, Cookie Policy, and Software EULA. Somma is built for personal study and exam practice.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">2. User Responsibilities</h4>
      <p className="mt-1 text-muted-foreground">
        Upload only materials you have permission to study. Do not upload malicious files, create burner accounts to farm starter quotas, scrape content, or use Somma for academic dishonesty. Violating accounts may be suspended.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">3. Privacy, Proctoring, and Marketplace Sharing</h4>
      <p className="mt-1 text-muted-foreground">
        You retain ownership of your uploaded files. Free-tier generated exam papers are published to the Community Exam Marketplace stripped of your user ID, email, raw files, and scores. Optional proctoring runs locally in your browser and auto-deletes temporary face data after your exam ends.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">4. Intellectual Property</h4>
      <p className="mt-1 text-muted-foreground">
        Somma software, design, and branding belong to <strong className="font-semibold text-foreground">Adeoye Emmanuel Opeyemi</strong>. Do not copy, resell, or reverse-engineer the app without written permission.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">5. Disclaimer and Liability</h4>
      <p className="mt-1 text-muted-foreground">
        Somma is provided "as is" as a study aid. Always cross-check graded explanations against your official course materials. We are not liable for data loss, downtime, or reliance on AI-generated feedback.
      </p>
    </div>

    <div>
      <h4 className="font-semibold text-foreground">6. Contact and Governing Law</h4>
      <p className="mt-1 text-muted-foreground">
        Legal and privacy inquiries: <a href="mailto:adeptswe@gmail.com" className="text-foreground underline underline-offset-2">adeptswe@gmail.com</a>. Support: <a href="mailto:adeoyeopeyemi951@gmail.com" className="text-foreground underline underline-offset-2">adeoyeopeyemi951@gmail.com</a>. These terms follow the laws of the <strong className="font-semibold text-foreground">Federal Republic of Nigeria</strong>.
      </p>
    </div>
  </div>
);

const InfoModal: React.FC<InfoModalProps> = ({ onClose, initialTab = 'faq' }) => {
  const [activeTab, setActiveTab] = useState<InfoModalTab>(initialTab);

  return (
    <div
      className="fixed inset-0 bg-[#1e1e1c]/75 backdrop-blur-sm flex justify-center items-center z-50 p-4 animate-fade-in"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Somma Help and Legal Information"
    >
      <div
        className="bg-card text-card-foreground border border-border rounded-none shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center p-4 border-b border-border sticky top-0 bg-card/95 backdrop-blur-sm gap-2">
          <div className="flex flex-wrap border border-border rounded-none p-1">
            <button
              type="button"
              onClick={() => setActiveTab('faq')}
              className={`px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider rounded-none transition-colors ${
                activeTab === 'faq'
                  ? 'bg-primary text-primary-foreground font-semibold'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              FAQ
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('credits')}
              className={`px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider rounded-none transition-colors ${
                activeTab === 'credits'
                  ? 'bg-primary text-primary-foreground font-semibold'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              Credits
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('terms')}
              className={`px-3.5 py-1.5 text-xs font-mono uppercase tracking-wider rounded-none transition-colors ${
                activeTab === 'terms'
                  ? 'bg-primary text-primary-foreground font-semibold'
                  : 'text-muted-foreground hover:bg-muted hover:text-foreground'
              }`}
            >
              Terms &amp; Conditions
            </button>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close dialog"
            className="inline-flex size-9 items-center justify-center rounded-none border border-transparent text-muted-foreground hover:border-border hover:bg-muted hover:text-foreground transition-colors shrink-0"
          >
            <X className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 md:p-8 text-sm leading-relaxed">
          {activeTab === 'faq' && <FAQContent />}
          {activeTab === 'credits' && <TeamCreditsSection variant="compact" />}
          {activeTab === 'terms' && <TermsContent />}
        </div>
      </div>
    </div>
  );
};

export default InfoModal;
