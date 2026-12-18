import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  ArrowRight, Bot, Languages, Mic, MicOff, Send, Sparkles, Volume2, X,
} from 'lucide-react';
import axiosClient, { getErrorMessage } from '../api/axiosClient';

const DEFAULT_SUGGESTIONS = {
  en: [
    'What is the production in West Plot?',
    'What is the pending worker salary balance?',
    'Show machinery status and substitute counts',
    'Which approvals are pending from Manager?',
  ],
  ta: [
    'மேற்கு பிரிவு (West Plot) உப்பு உற்பத்தி எவ்வளவு?',
    'தொழிலாளர் நிலுவை சம்பளம் எவ்வளவு?',
    'இயந்திரங்கள் மற்றும் மாற்று எண்ணிக்கை காட்டு',
    'நிலுவையில் உள்ள ஒப்புதல்கள் என்ன?',
  ],
};

export default function MdAiAssistant({ compact = false, onClose }) {
  const navigate = useNavigate();
  const [question, setQuestion] = useState('');
  const [language, setLanguage] = useState('auto'); // 'auto' | 'en' | 'ta'
  const [suggestions, setSuggestions] = useState(DEFAULT_SUGGESTIONS);
  const [messages, setMessages] = useState([
    {
      id: 'welcome',
      role: 'assistant',
      language: 'en',
      answer:
        'Vanakkam! Ask any question about salt production, gypsum, expenses, stock, dispatches, labour, pans, or pending approvals in English or தமிழ் — I will reply and display the live ERP details right here.',
      highlights: [],
      table: null,
    },
  ]);
  const [loading, setLoading] = useState(false);
  const [listening, setListening] = useState(false);
  const [spokenText, setSpokenText] = useState('');
  const [error, setError] = useState('');
  const recognitionRef = useRef(null);
  const finalTranscriptRef = useRef('');
  const interimTranscriptRef = useRef('');
  const feedEndRef = useRef(null);
  const msgCounterRef = useRef(1);

  const speechSupported =
    typeof window !== 'undefined' &&
    Boolean(window.SpeechRecognition || window.webkitSpeechRecognition);

  useEffect(() => {
    axiosClient
      .get('/md-ai/suggestions')
      .then((res) => {
        if (res.data?.data) setSuggestions(res.data.data);
      })
      .catch(() => {});
  }, []);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages, loading]);

  useEffect(() => () => {
    try {
      recognitionRef.current?.abort?.();
    } catch { /* ignore cleanup error */ }
  }, []);

  const submitQuestion = async (rawText, { keepSpoken = false } = {}) => {
    const q = (rawText ?? question).trim();
    if (!q || loading) return;

    setError('');
    setQuestion('');
    if (!keepSpoken) setSpokenText('');
    const userMsgId = `u-${msgCounterRef.current++}`;
    const userMsg = { id: userMsgId, role: 'user', text: q };
    setMessages((prev) => [...prev, userMsg]);
    setLoading(true);

    try {
      const res = await axiosClient.post('/md-ai/ask', {
        question: q,
        language,
      });
      const d = res.data.data;
      const botMsgId = `a-${msgCounterRef.current++}`;
      setMessages((prev) => [
        ...prev,
        {
          id: botMsgId,
          role: 'assistant',
          language: d.language || 'en',
          mode: d.mode,
          answer: d.answer,
          highlights: d.highlights || [],
          table: d.table || null,
          routeHint: d.routeHint || null,
        },
      ]);
    } catch (err) {
      setError(getErrorMessage(err));
    } finally {
      setLoading(false);
    }
  };

  const toggleVoiceInput = () => {
    if (!speechSupported) {
      setError('Voice recognition is not supported in this browser. Please use Chrome or Edge.');
      return;
    }
    if (listening) {
      try {
        recognitionRef.current?.stop?.();
      } catch { /* ignore stop errors */ }
      setListening(false);
      return;
    }

    try {
      recognitionRef.current?.abort?.();
    } catch { /* ignore previous abort errors */ }

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    const rec = new SpeechRec();
    rec.lang = language === 'ta' ? 'ta-IN' : 'en-IN';
    rec.interimResults = true;
    rec.continuous = false;
    rec.maxAlternatives = 1;

    finalTranscriptRef.current = '';
    interimTranscriptRef.current = '';
    setError('');
    setSpokenText('');

    rec.onresult = (event) => {
      let finalStr = '';
      let interimStr = '';
      for (let i = 0; i < event.results.length; i += 1) {
        const res = event.results[i];
        const part = res?.[0]?.transcript || '';
        if (res.isFinal) {
          finalStr += `${part} `;
        } else {
          interimStr += `${part} `;
        }
      }
      finalStr = finalStr.trim();
      interimStr = interimStr.trim();
      const combined = [finalStr, interimStr].filter(Boolean).join(' ').trim();
      finalTranscriptRef.current = finalStr;
      interimTranscriptRef.current = combined;
      if (combined) {
        setSpokenText(combined);
        setQuestion(combined);
      }
    };

    rec.onerror = (event) => {
      const code = event?.error;
      if (code === 'not-allowed' || code === 'service-not-allowed') {
        setError('Microphone access was blocked. Allow microphone permission and try again.');
      } else if (code === 'no-speech') {
        setError('No voice detected. Please speak into the microphone and try again.');
      } else if (code === 'audio-capture') {
        setError('No working microphone was detected on this device.');
      } else if (code === 'network') {
        setError('Speech service requires an active connection; check mic/internet or type your question.');
      } else if (code && code !== 'aborted') {
        setError(`Voice input failed (${code}). Please try again.`);
      }
      setListening(false);
    };

    rec.onend = () => {
      setListening(false);
      const captured = (finalTranscriptRef.current || interimTranscriptRef.current || '').trim();
      if (captured) {
        setSpokenText(captured);
        setQuestion(captured);
        submitQuestion(captured, { keepSpoken: true });
      }
    };

    recognitionRef.current = rec;
    try {
      setListening(true);
      rec.start();
    } catch (err) {
      setListening(false);
      setError(err?.message || 'Unable to start voice recognition.');
    }
  };

  const speakAnswer = (text, lang) => {
    if (typeof window === 'undefined' || !window.speechSynthesis || !text) return;
    window.speechSynthesis.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    utter.lang = lang === 'ta' ? 'ta-IN' : 'en-IN';
    window.speechSynthesis.speak(utter);
  };

  const handleSubmit = (e) => {
    e.preventDefault();
    submitQuestion();
  };

  const activeChips = language === 'ta'
    ? suggestions.ta
    : language === 'en'
      ? suggestions.en
      : [...suggestions.en.slice(0, 2), ...suggestions.ta.slice(0, 2)];

  return (
    <div className={`md-ai-card card${compact ? ' md-ai-compact' : ''}`}>
      <div className="card-header md-ai-header">
        <div className="md-ai-title-wrap">
          <div className="md-ai-badge-icon">
            <Sparkles size={16} />
          </div>
          <div>
            <div className="card-title" style={{ gap: 8 }}>
              <span>SBM MD AI Assistant</span>
              <span className="status-badge badge-info" style={{ fontSize: 10.5 }}>
                English / தமிழ்
              </span>
            </div>
            <div className="text-muted" style={{ fontSize: 11.5 }}>
              Ask in English or Tamil — live ERP details appear below in the same language
            </div>
          </div>
        </div>

        <div className="md-ai-controls">
          <label className="md-ai-lang-wrap" title="Response Language">
            <Languages size={14} />
            <select
              className="form-control md-ai-lang-select"
              value={language}
              onChange={(e) => setLanguage(e.target.value)}
            >
              <option value="auto">Auto (EN / தமிழ்)</option>
              <option value="en">English</option>
              <option value="ta">தமிழ் (Tamil)</option>
            </select>
          </label>
          {onClose && (
            <button type="button" className="icon-btn" onClick={onClose} aria-label="Close AI Assistant">
              <X size={16} />
            </button>
          )}
        </div>
      </div>

      {/* Quick Prompt Chips */}
      <div className="md-ai-chips">
        {activeChips.map((chip) => (
          <button
            key={chip}
            type="button"
            className="md-ai-chip"
            onClick={() => submitQuestion(chip)}
            disabled={loading}
          >
            {chip}
          </button>
        ))}
      </div>

      {/* Response & Details Feed */}
      <div className="md-ai-feed">
        {messages.map((m) => (
          <div key={m.id} className={`md-ai-msg ${m.role === 'user' ? 'is-user' : 'is-bot'}`}>
            {m.role === 'user' ? (
              <div className="md-ai-user-bubble">{m.text}</div>
            ) : (
              <div className="md-ai-bot-bubble">
                <div className="md-ai-bot-top">
                  <span className="md-ai-bot-label">
                    <Bot size={14} />
                    <span>{m.language === 'ta' ? 'தமிழ் பதில்' : 'English Answer'}</span>
                  </span>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                    <button
                      type="button"
                      className="btn btn-ghost btn-sm"
                      onClick={() => speakAnswer(m.answer, m.language)}
                      title={m.language === 'ta' ? 'பதிலைக் கேட்க' : 'Read aloud'}
                    >
                      <Volume2 size={13} />
                    </button>
                    {m.routeHint?.path && (
                      <button
                        type="button"
                        className="btn btn-outline btn-sm"
                        onClick={() => {
                          if (onClose) onClose();
                          navigate(m.routeHint.path);
                        }}
                      >
                        <span>{m.routeHint.label}</span>
                        <ArrowRight size={12} />
                      </button>
                    )}
                  </div>
                </div>

                <p className="md-ai-answer-text">{m.answer}</p>

                {m.highlights?.length > 0 && (
                  <div className="md-ai-highlights">
                    {m.highlights.map((h, idx) => (
                      <div key={idx} className="md-ai-highlight-box">
                        <span className="md-ai-highlight-label">{h.label}</span>
                        <strong className="md-ai-highlight-val">{h.value}</strong>
                      </div>
                    ))}
                  </div>
                )}

                {m.table?.rows?.length > 0 && (
                  <div className="md-ai-table-wrap">
                    <div className="md-ai-table-title">{m.table.title}</div>
                    <div className="table-scroll">
                      <table className="data-table md-ai-table">
                        <thead>
                          <tr>
                            {m.table.columns.map((col) => (
                              <th key={col.key}>{col.label}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {m.table.rows.map((row, rIdx) => (
                            <tr key={rIdx}>
                              {m.table.columns.map((col) => (
                                <td key={col.key}>
                                  {row[col.key] === null || row[col.key] === undefined || row[col.key] === ''
                                    ? '-'
                                    : String(row[col.key])}
                                </td>
                              ))}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                )}
              </div>
            )}
          </div>
        ))}

        {loading && (
          <div className="md-ai-msg is-bot">
            <div className="md-ai-bot-bubble text-muted">
              {language === 'ta'
                ? 'தரவுத்தளத்தில் இருந்து விவரங்களைப் பெறுகிறது...'
                : 'Querying live ERP database...'}
            </div>
          </div>
        )}

        {error && <div className="alert-banner danger" style={{ marginTop: 8 }}>{error}</div>}
        <div ref={feedEndRef} />
      </div>

      {/* Live Spoken Words Banner */}
      {(listening || spokenText) && (
        <div className={`md-ai-voice-preview ${listening ? 'is-listening' : ''}`}>
          <span className="md-ai-voice-label">
            {listening ? (language === 'ta' ? 'கேட்கிறது...' : 'Listening...') : (language === 'ta' ? 'பேசியது:' : 'Spoken:')}
          </span>
          <span className="md-ai-voice-text">
            {spokenText || (language === 'ta' ? 'உங்கள் கேள்வியைச் சொல்லுங்கள்...' : 'Speak your question now...')}
          </span>
        </div>
      )}

      {/* Input Bar */}
      <form className="md-ai-input-bar" onSubmit={handleSubmit}>
        <input
          type="text"
          className="form-control md-ai-input"
          value={question}
          onChange={(e) => setQuestion(e.target.value)}
          placeholder={
            language === 'ta'
              ? 'உங்கள் கேள்வியை தமிழில் அல்லது ஆங்கிலத்தில் கேளுங்கள்...'
              : 'Ask anything in English or தமிழ் (e.g., "Today salt production?" / "இந்த மாத செலவு எவ்வளவு?")'
          }
          disabled={loading}
        />
        {speechSupported && (
          <button
            type="button"
            className={`btn ${listening ? 'btn-danger' : 'btn-outline'}`}
            onClick={toggleVoiceInput}
            title={listening ? 'Stop voice input' : 'Ask by voice'}
          >
            {listening ? <MicOff size={15} /> : <Mic size={15} />}
          </button>
        )}
        <button type="submit" className="btn btn-primary" disabled={loading || !question.trim()}>
          <Send size={15} />
          <span>{language === 'ta' ? 'கேள்' : 'Ask'}</span>
        </button>
      </form>
    </div>
  );
}
