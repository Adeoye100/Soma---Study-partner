import React, { useState } from 'react';
import { Mail, XCircle } from 'lucide-react';
import { WhatsAppIcon } from '@/components/brand-icons';

interface InfoModalProps {
  onClose: () => void;
}

const FAQContent: React.FC = () => (
  <div className="space-y-6">
    <h3 className="text-xl font-bold text-slate-800 dark:text-slate-100 transition-colors duration-300">Frequently Asked Questions</h3>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">1. What is Somma – Study Partner?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma is an AI-powered study companion built to enhance learning, revision, and academic productivity. It helps students organize study materials, generate practice quizzes and exams from notes, and track mastery through interactive assessments.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">2. Who developed Somma?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma – Study Partner was created and developed by <strong className="font-semibold text-slate-800 dark:text-slate-100">Adeoye Opeyemi</strong>, dedicated to building technology that promotes education and student learning.</p>
      <div className="flex flex-wrap items-center gap-4 mt-2">
        <a href="mailto:adeoyeopeyemi951@gmail.com" className="flex items-center gap-2 text-sm text-primary hover:underline transition-colors duration-200">
          <Mail className="h-4 w-4" /> adeoyeopeyemi951@gmail.com
        </a>
        <a href="https://wa.me/2348124068599" target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-primary hover:underline transition-colors duration-200">
          <WhatsAppIcon className="h-4 w-4" /> +234 812 406 8599
        </a>
      </div>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">3. What is Somma used for?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma is designed for educational and academic study. It assists students in synthesizing course notes, testing understanding through generated questions, and preparing effectively for tests and examinations.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">4. Is my data safe on Somma?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Yes. Somma prioritizes user privacy and security. Your personal information, uploaded documents, and exam histories remain private to your account. We do not sell your data to third parties, and you can delete your uploaded documents or account at any time.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">5. How does Somma generate exams and evaluate answers?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma extracts concepts directly from your uploaded materials to create objective and written questions. For written questions, it references source-based rubrics to assess key concepts and offer constructive feedback.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">6. Can I share Somma with others?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Yes, you are welcome to share Somma with classmates and study partners to support collaborative learning and exam preparation.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">7. How can I contact support or provide feedback?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">You can reach out to <strong className="font-semibold text-slate-800 dark:text-slate-100">Adeoye Opeyemi</strong> via email or WhatsApp for technical support, feature suggestions, or general inquiries.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">8. Is Somma free to use?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma offers core study and practice assessment features for students. Future updates may introduce additional capabilities to support more specialized study workflows.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">9. What makes Somma different?</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma centers around your own study material, combining active retrieval practice, rubric-based feedback, and spaced revision tracking to help you retain concepts faster and prepare for exams with confidence.</p>
    </div>
  </div>
);

const TermsContent: React.FC = () => (
  <div className="space-y-6">
    <h3 className="text-xl font-bold text-slate-800 dark:text-slate-100 transition-colors duration-300">Terms and Conditions</h3>
    <p className="text-xs text-slate-500 dark:text-slate-400 transition-colors duration-300">Effective Date: October 28, 2025</p>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">1. Introduction</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Welcome to Somma – Study Partner (“Somma”, “we”, “our”, or “us”). By accessing or using this application, you agree to comply with and be bound by these Terms and Conditions. Somma is designed for educational and learning purposes.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">2. User Responsibilities</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">You agree to use Somma for personal learning and exam practice, provide accurate account information, and ensure you have the necessary rights to any materials you upload. Unauthorized access or abuse of the service may result in suspension.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">3. Privacy and Data Protection</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">We treat your data with care. Uploaded study materials and practice exam records are used solely to provide and improve your study experience. We do not sell your personal data. You retain ownership of your study files and may delete them at any time.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">4. Intellectual Property Rights</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">All application software, design, branding, and platform features of Somma are the intellectual property of <strong className="font-semibold text-slate-800 dark:text-slate-100">Adeoye Emmanuel Opeyemi</strong>. You may not copy, reverse-engineer, resell, or distribute platform assets without explicit written authorization.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">5. Limitation of Liability</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Somma is provided on an "as is" and "as available" basis. While we strive for accuracy and continuous uptime, Somma is not liable for data loss, service interruptions, or reliance on AI-generated review suggestions.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">6. Acceptable Use Policy</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">Users must not use Somma to upload malicious content, compromise system integrity, or engage in academic dishonesty. Accounts found violating these rules may be suspended or terminated immediately.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">7. Contact and Support</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">For inquiries, support, or feedback, please contact <strong className="font-semibold text-slate-800 dark:text-slate-100">Adeoye Opeyemi</strong> at adeoyeopeyemi951@gmail.com or via WhatsApp at +234 812 406 8599.</p>
    </div>

    <div>
      <h4 className="font-semibold text-slate-800 dark:text-slate-100 transition-colors duration-300">8. Governing Law</h4>
      <p className="mt-1 text-slate-600 dark:text-slate-300 transition-colors duration-300">These Terms shall be governed by and construed in accordance with the laws of the <strong className="font-semibold text-slate-800 dark:text-slate-100">Federal Republic of Nigeria</strong>.</p>
    </div>
  </div>
);

const InfoModal: React.FC<InfoModalProps> = ({ onClose }) => {
  const [activeTab, setActiveTab] = useState<'faq' | 'terms'>('faq');

  return (
    <div
      className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center z-50 animate-fade-in"
      onClick={onClose}
    >
      <div
        className="bg-white dark:bg-slate-800 rounded-2xl shadow-2xl w-full max-w-3xl max-h-[90vh] flex flex-col transition-colors duration-300"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex justify-between items-center p-4 border-b border-slate-200 dark:border-slate-700 sticky top-0 bg-white/80 dark:bg-slate-800/80 backdrop-blur-sm transition-colors duration-300">
          <div className="flex border border-border rounded-lg p-1 transition-colors duration-200">
            <button
              onClick={() => setActiveTab('faq')}
              className={`px-4 py-1 text-sm font-semibold rounded-md transition-colors ${
                activeTab === 'faq'
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              FAQ
            </button>
            <button
              onClick={() => setActiveTab('terms')}
              className={`px-4 py-1 text-sm font-semibold rounded-md transition-colors ${
                activeTab === 'terms'
                  ? 'bg-primary text-primary-foreground shadow-xs'
                  : 'text-muted-foreground hover:bg-muted'
              }`}
            >
              Terms & Conditions
            </button>
          </div>
          <button onClick={onClose} aria-label="Close dialog" className="p-2 rounded-full text-muted-foreground hover:bg-muted transition-colors duration-200">
            <XCircle className="h-6 w-6" />
          </button>
        </div>

        <div className="overflow-y-auto p-6 md:p-8 text-slate-600 dark:text-slate-300 text-base leading-relaxed transition-colors duration-300">
          {activeTab === 'faq' ? <FAQContent /> : <TermsContent />}
        </div>
      </div>
    </div>
  );
};

export default InfoModal;