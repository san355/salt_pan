const { z } = require('zod');
const { askMdAssistant, getSuggestedPrompts } = require('../services/mdAiService');

const askSchema = z.object({
  question: z.string().trim().min(1, 'Please enter a question').max(1000),
  language: z.enum(['auto', 'en', 'ta']).optional().default('auto'),
});

/**
 * POST /api/md-ai/ask
 * Answers an MD question in the same language (English or Tamil) using live ERP data.
 */
async function askQuestion(req, res, next) {
  try {
    const { question, language } = req.body;
    const result = await askMdAssistant({ question, preferredLanguage: language });
    res.json({
      success: true,
      data: result,
    });
  } catch (err) {
    next(err);
  }
}

/**
 * GET /api/md-ai/suggestions
 * Returns curated starter prompts in English and Tamil for the MD Assistant UI.
 */
async function getSuggestions(req, res) {
  res.json({
    success: true,
    data: getSuggestedPrompts(),
  });
}

module.exports = {
  askSchema,
  askQuestion,
  getSuggestions,
};
